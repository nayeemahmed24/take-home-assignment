export const apiSpec = {
  openapi: "3.0.3",
  info: {
    title: "DocReview API",
    version: "1.0.0",
    description:
      "PDF upload, LLM-powered extraction, and human review workflow.",
  },
  servers: [{ url: "/", description: "Current server" }],
  paths: {
    "/health": {
      get: {
        summary: "Health check",
        description: "Returns the service and database status.",
        tags: ["System"],
        responses: {
          "200": {
            description: "Healthy",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Health" },
              },
            },
          },
          "503": {
            description: "Database unavailable",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Health" },
              },
            },
          },
        },
      },
    },
    "/documents": {
      get: {
        summary: "List documents",
        tags: ["Documents"],
        responses: {
          "200": {
            description: "Document list with progress counts",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/DocumentList" },
              },
            },
          },
        },
      },
      post: {
        summary: "Upload a new document",
        tags: ["Documents"],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file", "type"],
                properties: {
                  file: {
                    type: "string",
                    format: "binary",
                    description: "The PDF file",
                  },
                  type: {
                    type: "string",
                    enum: ["invoice", "lease", "market_report"],
                  },
                  title: { type: "string", maxLength: 200 },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Document created and queued for extraction",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/VersionAccepted" },
              },
            },
          },
          "400": { $ref: "#/components/responses/BadRequest" },
        },
      },
    },
    "/documents/{id}": {
      get: {
        summary: "Get a document with its current version",
        tags: ["Documents"],
        parameters: [{ $ref: "#/components/parameters/documentId" }],
        responses: {
          "200": {
            description: "Document detail",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/DocumentDetail" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
    "/documents/{id}/versions": {
      post: {
        summary: "Upload a new version of an existing document",
        tags: ["Versions"],
        parameters: [{ $ref: "#/components/parameters/documentId" }],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: {
                  file: {
                    type: "string",
                    format: "binary",
                    description: "The PDF file",
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Version created and queued",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/VersionAccepted" },
              },
            },
          },
          "400": { $ref: "#/components/responses/BadRequest" },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
    "/documents/{id}/versions/{n}": {
      get: {
        summary: "Get version detail with extracted values and reviews",
        tags: ["Versions"],
        parameters: [
          { $ref: "#/components/parameters/documentId" },
          { $ref: "#/components/parameters/versionNo" },
        ],
        responses: {
          "200": {
            description: "Version detail",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/VersionDetail" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
    "/documents/{id}/versions/{n}/retry": {
      post: {
        summary: "Retry a failed extraction",
        tags: ["Versions"],
        parameters: [
          { $ref: "#/components/parameters/documentId" },
          { $ref: "#/components/parameters/versionNo" },
        ],
        responses: {
          "200": {
            description: "Version status after retry attempt",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/VersionAccepted" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
    "/documents/{id}/progress": {
      get: {
        summary: "Review progress for the current version",
        tags: ["Documents"],
        parameters: [{ $ref: "#/components/parameters/documentId" }],
        responses: {
          "200": {
            description: "Progress counts",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Progress" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
    "/values/{id}/review": {
      post: {
        summary: "Approve or correct an extracted value",
        tags: ["Reviews"],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
            description: "Extracted value ID",
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ReviewRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "Review created",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Review" },
              },
            },
          },
          "400": { $ref: "#/components/responses/BadRequest" },
          "404": { $ref: "#/components/responses/NotFound" },
          "409": {
            description:
              "A newer version has been extracted; review its values instead",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ApiError" },
              },
            },
          },
        },
      },
    },
  },
  components: {
    parameters: {
      documentId: {
        name: "id",
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
        description: "Document ID",
      },
      versionNo: {
        name: "n",
        in: "path",
        required: true,
        schema: { type: "integer", minimum: 1 },
        description: "Version number",
      },
    },
    responses: {
      BadRequest: {
        description: "Invalid request",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/ApiError" },
          },
        },
      },
      NotFound: {
        description: "Resource not found",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/ApiError" },
          },
        },
      },
    },
    schemas: {
      Health: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["ok", "degraded"] },
          service: { type: "string", example: "api" },
          db: { type: "string", enum: ["up", "down"] },
        },
      },
      VersionAccepted: {
        type: "object",
        properties: {
          id: { type: "string" },
          version: { type: "integer" },
          status: { type: "string", enum: ["queued", "extracting", "extracted", "failed"] },
        },
      },
      Progress: {
        type: "object",
        properties: {
          version: { type: "integer" },
          pending: { type: "integer" },
          approved: { type: "integer" },
          corrected: { type: "integer" },
          carriedOver: { type: "integer" },
          total: { type: "integer" },
        },
      },
      Review: {
        type: "object",
        properties: {
          id: { type: "integer" },
          action: { type: "string", enum: ["approved", "corrected"] },
          correctedValue: { type: "string", nullable: true },
          note: { type: "string", nullable: true },
          carriedFromReviewId: { type: "integer", nullable: true },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      ReviewRequest: {
        oneOf: [
          {
            type: "object",
            required: ["action"],
            properties: {
              action: { type: "string", enum: ["approve"] },
              note: { type: "string", maxLength: 2000 },
            },
          },
          {
            type: "object",
            required: ["action", "value"],
            properties: {
              action: { type: "string", enum: ["correct"] },
              value: { type: "string", minLength: 1 },
              note: { type: "string", maxLength: 2000 },
            },
          },
        ],
      },
      ExtractedValue: {
        type: "object",
        properties: {
          id: { type: "string" },
          field: { type: "string" },
          fieldType: { type: "string", enum: ["string", "date", "money", "number", "percent"] },
          value: { type: "string", nullable: true },
          evidence: { type: "string", nullable: true },
          gapReason: { type: "string", nullable: true },
          effectiveValue: { type: "string", nullable: true },
          reviewState: { type: "string", enum: ["pending", "approved", "corrected", "carried_over"] },
          reviews: { type: "array", items: { $ref: "#/components/schemas/Review" } },
          previous: { nullable: true, $ref: "#/components/schemas/PreviousValue" },
        },
      },
      PreviousValue: {
        type: "object",
        properties: {
          versionNo: { type: "integer" },
          value: { type: "string", nullable: true },
          evidence: { type: "string", nullable: true },
          gapReason: { type: "string", nullable: true },
          review: { nullable: true, $ref: "#/components/schemas/Review" },
        },
      },
      VersionDetail: {
        type: "object",
        properties: {
          documentId: { type: "string" },
          version: { type: "integer" },
          status: { type: "string", enum: ["queued", "extracting", "extracted", "failed"] },
          error: { type: "string", nullable: true },
          createdAt: { type: "string", format: "date-time" },
          reviewable: { type: "boolean" },
          values: { type: "array", items: { $ref: "#/components/schemas/ExtractedValue" } },
        },
      },
      DocumentDetail: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: ["invoice", "lease", "market_report"] },
          title: { type: "string" },
          version: { type: "integer" },
          status: { type: "string", enum: ["queued", "extracting", "extracted", "failed"] },
          error: { type: "string", nullable: true },
          createdAt: { type: "string", format: "date-time" },
          reviewable: { type: "boolean" },
          latestExtractedVersion: { type: "integer", nullable: true },
          values: { type: "array", items: { $ref: "#/components/schemas/ExtractedValue" } },
        },
      },
      DocumentList: {
        type: "object",
        properties: {
          documents: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                type: { type: "string", enum: ["invoice", "lease", "market_report"] },
                title: { type: "string" },
                version: { type: "integer" },
                status: { type: "string", enum: ["queued", "extracting", "extracted", "failed"] },
                error: { type: "string", nullable: true },
                progress: { $ref: "#/components/schemas/Progress" },
              },
            },
          },
        },
      },
      ApiError: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: {
                type: "string",
                enum: ["invalid_request", "not_found", "version_superseded", "internal"],
              },
              message: { type: "string" },
            },
          },
        },
      },
    },
  },
};
