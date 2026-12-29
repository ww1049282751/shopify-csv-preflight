import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runPreflight, isValidGs1CheckDigit } from "../src/validators.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("GS1 Mod-10 check digit validation", () => {
  assert.equal(isValidGs1CheckDigit("036000291452"), true);
  assert.equal(isValidGs1CheckDigit("4006381333931"), true);
  assert.equal(isValidGs1CheckDigit("036000291459"), false);
  assert.equal(isValidGs1CheckDigit("36000291452"), false); // 11 digits
});

test("Clean Shopify sample passes with zero errors and zero warnings", () => {
  const buf = fs.readFileSync(path.join(ROOT, "samples/clean-shopify-feed.csv"));
  const report = runPreflight(buf, { filename: "clean-shopify-feed.csv" });
  assert.equal(report.platform, "shopify");
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.passed, true);
  assert.equal(report.rowCount, 4);
});

test("Broken supplier sample catches all 6 fault categories", () => {
  const buf = fs.readFileSync(path.join(ROOT, "samples/broken-supplier-feed.csv"));
  const report = runPreflight(buf, { filename: "broken-supplier-feed.csv" });
  const codes = new Set(report.issues.map((i) => i.code));

  assert.equal(report.passed, false);
  // 1. Barcode E+11 & leading zeros
  assert.ok(codes.has("BARCODE_SCIENTIFIC_NOTATION"));
  assert.ok(codes.has("BARCODE_LEADING_ZERO_LOST"));
  assert.ok(codes.has("BARCODE_INVALID_CHECKSUM"));
  // 2. Price guardrails
  assert.ok(codes.has("PRICE_ZERO"));
  assert.ok(codes.has("PRICE_NEGATIVE"));
  assert.ok(codes.has("PRICE_EU_COMMA_DECIMAL"));
  assert.ok(codes.has("PRICE_COMPARE_BELOW_SALE"));
  assert.ok(codes.has("PRICE_BELOW_COST"));
  // 3. Duplicate SKU & variant options
  assert.ok(codes.has("DUPLICATE_SKU"));
  assert.ok(codes.has("DUPLICATE_VARIANT_OPTIONS"));
  // 4. UTF-8 BOM, mojibake, column mismatch
  assert.ok(codes.has("UTF8_BOM_DETECTED"));
  assert.ok(codes.has("MOJIBAKE_DETECTED"));
  assert.ok(codes.has("COLUMN_COUNT_MISMATCH"));
  // 5. CSV formula injection
  assert.ok(codes.has("CSV_FORMULA_INJECTION"));
  // 6. Media & inventory
  assert.ok(codes.has("INVALID_IMAGE_URL"));
  assert.ok(codes.has("MISSING_PRODUCT_IMAGE"));
  assert.ok(codes.has("INVENTORY_NEGATIVE"));
  assert.ok(codes.has("INVENTORY_BLANK_RISK"));
  assert.ok(codes.has("INVENTORY_NON_INTEGER"));
});

test("WooCommerce CSV detection and semicolon delimiter diagnostics", () => {
  const wooCsv = [
    "SKU;Name;Regular price;Stock;GTIN, UPC, EAN, or ISBN;Images",
    "WOO-01;Espresso Mug;14,90;25;1.23457E+11;https://cdn.example.com/mug.jpg",
    "WOO-01;Espresso Mug Duplicate;;999999;36000291452;",
  ].join("\n");

  const report = runPreflight(wooCsv, { filename: "woo-eu.csv" });
  const codes = new Set(report.issues.map((i) => i.code));

  assert.equal(report.platform, "woocommerce");
  assert.equal(report.delimiter, ";");
  assert.ok(codes.has("SEMICOLON_DELIMITER_DETECTED"));
  assert.ok(codes.has("BARCODE_SCIENTIFIC_NOTATION"));
  assert.ok(codes.has("BARCODE_LEADING_ZERO_LOST"));
  assert.ok(codes.has("PRICE_EU_COMMA_DECIMAL"));
  assert.ok(codes.has("PRICE_EMPTY"));
  assert.ok(codes.has("DUPLICATE_SKU"));
  assert.ok(codes.has("INVENTORY_EXTREME_VALUE"));
  assert.ok(codes.has("MISSING_PRODUCT_IMAGE"));
});

test("Unclosed quotes are caught deterministically", () => {
  const brokenQuotes = [
    "Handle,Title,Variant SKU,Variant Price",
    'mug-01,"Ceramic Mug 12oz,MUG-01,19.99',
    "mug-02,Travel Tumbler,MUG-02,24.99",
  ].join("\n");

  const report = runPreflight(brokenQuotes);
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has("UNCLOSED_QUOTE"));
});

test("CLI outputs valid JSON and proper exit codes", () => {
  const cliPath = path.join(ROOT, "bin/cli.mjs");
  const cleanPath = path.join(ROOT, "samples/clean-shopify-feed.csv");
  const brokenPath = path.join(ROOT, "samples/broken-supplier-feed.csv");

  const cleanOut = execFileSync(process.execPath, [cliPath, cleanPath, "--json"], {
    encoding: "utf8",
  });
  const cleanJson = JSON.parse(cleanOut);
  assert.equal(cleanJson.passed, true);
  assert.equal(cleanJson.errorCount, 0);

  let exitCode = 0;
  let brokenOut = "";
  try {
    execFileSync(process.execPath, [cliPath, brokenPath, "--json"], {
      encoding: "utf8",
    });
  } catch (err) {
    exitCode = err.status;
    brokenOut = err.stdout;
  }
  assert.equal(exitCode, 1);
  const brokenJson = JSON.parse(brokenOut);
  assert.equal(brokenJson.passed, false);
  assert.ok(brokenJson.errorCount >= 10);
});
