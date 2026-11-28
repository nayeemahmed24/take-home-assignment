import { z } from "zod";
import type { DocumentType } from "./documents.js";

export const FIELD_TYPES = ["string", "date", "money", "number", "percent"] as const;
export const fieldTypeSchema = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof fieldTypeSchema>;

export interface FieldDefinition {
  field: string;
  type: FieldType;
}

/** The fields to extract per document type. A test keeps this equal to the fixtures. */
export const FIELD_DEFINITIONS: Record<DocumentType, readonly FieldDefinition[]> = {
  invoice: [
    { field: "invoice_number", type: "string" },
    { field: "issue_date", type: "date" },
    { field: "due_date", type: "date" },
    { field: "vendor_name", type: "string" },
    { field: "total_amount", type: "money" },
  ],
  lease: [
    { field: "tenant_name", type: "string" },
    { field: "monthly_rent", type: "money" },
    { field: "security_deposit", type: "money" },
    { field: "lease_start", type: "date" },
    { field: "term_months", type: "number" },
  ],
  market_report: [
    { field: "report_quarter", type: "string" },
    { field: "market_area", type: "string" },
    { field: "vacancy_rate", type: "percent" },
    { field: "average_rent_1br", type: "money" },
    { field: "year_over_year_rent_growth", type: "percent" },
    { field: "median_household_income", type: "money" },
  ],
};

// Digits with an optional sign and decimals: no currency sign, separators or "%".
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/, "Use digits only, such as 5230.29");

/** The canonical stored form of a value, by field type. */
export const FIELD_VALUE_SCHEMAS: Record<FieldType, z.ZodType<string>> = {
  string: z
    .string()
    .min(1, "A value is required")
    .refine((s) => s === s.trim(), "Remove leading and trailing spaces"),
  date: z.iso.date("Use a real date as YYYY-MM-DD"),
  money: decimal,
  number: decimal,
  percent: decimal,
};
