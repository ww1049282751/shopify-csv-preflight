# shopify-csv-preflight

**Zero-dependency CLI preflight validator for Shopify & WooCommerce supplier CSVs.**

Catch silent spreadsheet bugs **before** you upload a vendor catalog—Excel `1.23E+11` barcode truncation, stripped UPC/EAN leading zeros, European `19,95` comma decimals, UTF-8 BOM header drift, non-contiguous Handle variant overwrites, missing `Option1 Value`, CSV formula injection, and broken `Image Src` links.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-brightgreen.svg)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-blue.svg)](#)
[![Release: v1.1.0](https://img.shields.io/badge/release-v1.1.0-informational.svg)](https://github.com/ww1049282751/shopify-csv-preflight/releases)

---

## The Silent Failures Shopify & WooCommerce Won't Warn You About

```text
+-----------------------------------+-----------------------------------------------+-----------------------------------------+
| What Is Sitting in Your CSV Cell  | What Shopify / WooCommerce Does Silently      | What shopify-csv-preflight Flags        |
+-----------------------------------+-----------------------------------------------+-----------------------------------------+
| Variant Barcode: 1.23457E+11      | Saves literal "1.23457E+11" -> POS & GTIN fail| [ERROR] BARCODE_SCIENTIFIC_NOTATION     |
| Variant Barcode: 36000291452      | Stores 11-digit invalid UPC (lost leading 0)  | [ERROR] BARCODE_LEADING_ZERO_LOST       |
| Variant Price: 19,95 / 1.299,50   | Drops to $0.00 or inflates 100x to $1,995.00  | [ERROR] PRICE_EU_COMMA_DECIMAL          |
| Variant Price: 0.00 or (blank)    | Publishes live product for free               | [ERROR] PRICE_ZERO / PRICE_EMPTY        |
| \uFEFFHandle (UTF-8 BOM) + MÃ¼nich| "Missing headers: Handle" & garbled umlauts   | [WARN]  UTF8_BOM_DETECTED / MOJIBAKE    |
| Split Handle / Blank Option1 Value| Overwrites or silently drops product variants | [ERROR] NON_CONTIGUOUS_HANDLE /         |
|                                   |                                               |         MISSING_OPTION_VALUE            |
| C:\...\img.jpg / drive.google.com | Image fetch 404 / HTML page -> blank product  | [ERROR] INVALID_IMAGE_URL /             |
|                                   |                                               |         IMAGE_URL_NOT_DIRECT_DOWNLOAD   |
| =HYPERLINK("http://...")          | Executes formula when staff opens export      | [ERROR] CSV_FORMULA_INJECTION           |
+-----------------------------------+-----------------------------------------------+-----------------------------------------+
```

---

## 3-Second Local CLI Quick Start (Zero Install)

Run directly on any Shopify or WooCommerce CSV—no `npm install`, no credentials, no data leaves your machine:

```bash
npx -y github:ww1049282751/shopify-csv-preflight ./supplier-catalog.csv
```

Want to see it catch real bugs immediately? Clone and run a single command against all 5 anonymized bad-CSV fixtures in `examples/`:

```bash
git clone https://github.com/ww1049282751/shopify-csv-preflight.git
cd shopify-csv-preflight
node bin/cli.mjs examples/
```

---

## Real Anonymized Bad-CSV Test Fixtures (`examples/`)

Every fixture in `examples/` reproduces a real-world Shopify/WooCommerce supplier spreadsheet failure. Run any single file or the entire folder:

| Fixture (`examples/`) | Real-World Failure Mode Reproduced | Command to Try |
| :--- | :--- | :--- |
| [`excel-scientific-notation-1.23E+11-barcodes.csv`](examples/excel-scientific-notation-1.23E+11-barcodes.csv) | `1.23457E+11` barcode truncation, `8.91E+12` SKU corruption, stripped 1- & 2-digit UPC leading zeros, bad GS1 Mod-10 checksum | `node bin/cli.mjs examples/excel-scientific-notation-1.23E+11-barcodes.csv` |
| [`european-comma-decimal-prices.csv`](examples/european-comma-decimal-prices.csv) | Semicolon (`;`) delimiter, `19,95` & `1.299,50` EU decimal commas, `$0.00` freebie price, `Compare At < Price`, negative margin | `node bin/cli.mjs examples/european-comma-decimal-prices.csv` |
| [`utf8-bom-garbled-umlauts.csv`](examples/utf8-bom-garbled-umlauts.csv) | Raw `EF BB BF` UTF-8 BOM on column 1, `MÃ¼nchen` / `CafÃ©` / `â€™` Latin-1 mojibake, unescaped `14"` quote | `node bin/cli.mjs examples/utf8-bom-garbled-umlauts.csv` |
| [`broken-variant-handle-overwrite.csv`](examples/broken-variant-handle-overwrite.csv) | Non-contiguous `Handle` split across rows, duplicate `Handle + Option` collision, blank `Option1 Value`, duplicate SKU, orphan missing Handle | `node bin/cli.mjs examples/broken-variant-handle-overwrite.csv` |
| [`missing-image-src-404.csv`](examples/missing-image-src-404.csv) | Local `C:\Users\...` path, relative `/uploads/...`, Google Drive & Dropbox `?dl=0` HTML viewer links, unencoded URL spaces, `localhost`, blank `Image Src` | `node bin/cli.mjs examples/missing-image-src-404.csv` |

### Sample Terminal Output

```text
Shopify / WooCommerce CSV Preflight Report
──────────────────────────────────────────────────────────
File:      examples/broken-variant-handle-overwrite.csv
Detected:  platform=shopify  delimiter=","  rows=6  bom=no

Check Summary:
  • Barcode / Excel E+11 & Leading Zeros     PASS
  • Price & Margin Guardrails                PASS
  • Duplicate SKU / Handle Conflicts         5 issue(s)
  • UTF-8 BOM / Quotes / Column Alignment    PASS
  • CSV Formula Injection                    PASS
  • Images & Inventory Sanity                PASS

Detailed Findings:
  [ERROR] Line 5 (Handle) NON_CONTIGUOUS_HANDLE
          Value: "merino-crew-sweater"
          Why:   Handle 'merino-crew-sweater' reappears after another product's rows (first seen on line 2)...
  [ERROR] Line 5 (Variant SKU) DUPLICATE_SKU
          Value: "MCS-NVY-M"
  [ERROR] Line 5 (Handle) DUPLICATE_VARIANT_OPTIONS
          Value: "merino-crew-sweater (navy / m)"
  [ERROR] Line 6 (Option1 Value) MISSING_OPTION_VALUE
          Value: "merino-crew-sweater (Color: blank)"
  [ERROR] Line 7 (Handle) MISSING_HANDLE
          Value: "(blank)"
──────────────────────────────────────────────────────────
Result: 5 error(s), 0 warning(s) across 6 data row(s).
```

---

## Don't Use the Command Line? Use the Free Browser-Local Version

If your Shopify merchandising or operations team wants to check and clean supplier `.xlsx` / `.csv` files without touching a terminal—with a visual **Before → After cell diff**, automatic European decimal repair, 2D size-matrix expansion, and one-click clean CSV export (**100% browser-local, zero file upload, no signup**):

- **Free Browser-Local Preflight & Cleaner**: [RowLatch Free CSV & Excel Checker](https://rowlatch.crisplo.com/free-csv-check?utm_source=github&utm_medium=oss&utm_campaign=shopify_csv_preflight)
- **Full Shopify Safe Sync App & Rollback**: [RowLatch Homepage](https://rowlatch.crisplo.com/?utm_source=github&utm_medium=oss&utm_campaign=shopify_csv_preflight)
- **Quick-Reference Cheat Sheet & One-Liners (Gist)**: [Shopify & WooCommerce CSV Import Error Cheat Sheet](https://gist.github.com/ww1049282751/7882a73d58c7727f1406aec497f3e364)

---

## 6 Diagnostic Categories Covered

1. **Barcode & SKU Corruption (`barcode`)** — Excel scientific notation (`1.23E+11`), GS1 Mod-10 check-digit verification (GTIN-8 / UPC-A / EAN-13 / GTIN-14), and 1- or 2-digit stripped leading-zero recovery hints.
2. **Price & Margin Guardrails (`price`)** — `$0.00`, negative, blank, European comma-decimal (`19,95`, `1.299,50`), `Compare At < Price`, and `Price < Cost per item`.
3. **Variant, Handle & SKU Integrity (`duplicates`)** — Duplicate SKUs, non-contiguous Shopify `Handle` blocks, missing `Option1/2/3 Value` when declared on the parent product, duplicate `Handle + Option` combinations, and missing handles.
4. **Encoding, Delimiters & Quoting (`encoding`)** — Raw UTF-8 BOM (`EF BB BF`), semicolon (`;`) delimiters, unclosed or unescaped double quotes, column-count shifts, and UTF-8-as-Latin-1 mojibake (`MÃ¼nchen`, `CafÃ©`, `â€™`).
5. **CSV Formula Injection (`security`)** — OWASP leading `=`, `+`, `-`, `@`, `\t`, `\r` formula triggers while ignoring legitimate negative numbers in numeric columns.
6. **Images & Inventory Sanity (`media_inventory`)** — Missing primary product images, local Windows/Unix paths, relative paths, non-direct Google Drive / Dropbox `?dl=0` viewer URLs, `localhost`/private IPs, negative/non-integer/blank/extreme (`>100,000`) inventory values.

---

## CLI Options, Exit Codes & CI Integration

```bash
shopify-csv-preflight <file.csv | dir> [more-files...] [options]

Options:
  --platform <auto|shopify|woocommerce>  Override schema detection (default: auto)
  --delimiter <char>                     Force delimiter (e.g., "," or ";")
  --json                                 Output machine-readable JSON report
  --strict                               Exit code 1 on warnings as well as errors
  --no-color                             Disable ANSI colors
  -v, --version                          Show version
  -h, --help                             Show help
```

- **Exit `0`**: Clean—no errors (and no warnings when `--strict` is set).
- **Exit `1`**: One or more preflight errors detected (blocks CI/CD or scheduled feed pipelines).
- **Exit `2`**: Invalid CLI usage or path not found.

### Programmatic API (Node.js ESM)

```js
import fs from "node:fs";
import { runPreflight } from "./src/validators.mjs";

const csvBuffer = fs.readFileSync("./supplier-catalog.csv");
const report = runPreflight(csvBuffer, { filename: "supplier-catalog.csv" });

if (!report.passed) {
  console.error(`Blocked import: ${report.errorCount} error(s) found.`);
  process.exit(1);
}
```

## Running Tests

Zero external dependencies—runs with built-in `node:test` on Node.js `>= 18`:

```bash
node --test test/preflight.test.mjs
```

## License

MIT © 2026 Crisplo Studio
