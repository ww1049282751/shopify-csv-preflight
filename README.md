# shopify-csv-preflight

Zero-dependency Node.js CLI preflight validator for **Shopify** and **WooCommerce** supplier product CSVs.

Catch silent spreadsheet disasters **before** you upload a vendor catalog—Excel `1.23E+11` barcode corruption, stripped UPC/EAN leading zeros, accidental `$0.00` prices, European `19,95` comma decimals, duplicate SKUs, UTF-8 BOM header drift, malformed quotes, CSV formula injection, and broken images/inventory.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-brightgreen.svg)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-blue.svg)](#)

---

## Why This Exists (The Silent Catalog Bugs Importers Don't Warn You About)

Shopify and WooCommerce CSV importers often accept a corrupted supplier file with `200 OK`—and only later do you discover that POS barcode scanners beep red, a `$28.00` bestseller went live at `$0.00`, or an entire batch failed halfway with cryptic errors like `Validation failed: The variant already exists` or `Invalid CSV Header: Missing headers: Title`.

### Real Before / After Example

| Supplier CSV Cell (After Opening in Excel) | What Shopify / WooCommerce Does Silently | What `shopify-csv-preflight` Catches |
| :--- | :--- | :--- |
| `Variant Barcode`: `1.23457E+11` | Saves literal `"1.23457E+11"` — breaks POS & Google Shopping GTIN | `[ERROR] BARCODE_SCIENTIFIC_NOTATION` (quarantines row before write) |
| `Variant Barcode`: `36000291452` | Stores 11-digit invalid UPC (missing leading `0`) | `[ERROR] BARCODE_LEADING_ZERO_LOST` → suggests `'036000291452'` via GS1 Mod-10 |
| `Variant Price`: `0.00` or blank | Publishes product for free (`$0.00`) | `[ERROR] PRICE_ZERO` / `PRICE_EMPTY` |
| `Variant Price`: `19,95` (EU Excel) | Drops to `0` or turns `€19.95` into `€1,995.00` | `[ERROR] PRICE_EU_COMMA_DECIMAL` → suggests `19.95` |
| `\uFEFFHandle` (UTF-8 BOM) | Fails column-0 lookup (`Missing headers: Handle`) | `[WARN] UTF8_BOM_DETECTED` |
| `=HYPERLINK("http://...")` | Executes formula when staff opens exported CSV in Excel | `[ERROR] CSV_FORMULA_INJECTION` |
| Duplicate `Variant SKU` / `Option1 Value` | Overwrites stock unpredictably or aborts import mid-batch | `[ERROR] DUPLICATE_SKU` / `DUPLICATE_VARIANT_OPTIONS` |
| `C:\Users\vendor\navy.jpg` / `-5` stock | Image download fails; negative inventory corrupts availability | `[ERROR] INVALID_IMAGE_URL` / `INVENTORY_NEGATIVE` |

---

## Quick Start (Zero Install)

Run directly on any Shopify or WooCommerce CSV using `npx`:

```bash
npx -y github:ww1049282751/shopify-csv-preflight ./supplier-catalog.csv
```

Or clone and test against the bundled broken supplier sample:

```bash
git clone https://github.com/ww1049282751/shopify-csv-preflight.git
cd shopify-csv-preflight
node bin/cli.mjs samples/broken-supplier-feed.csv
```

### Sample Terminal Output

```text
Shopify / WooCommerce CSV Preflight Report
──────────────────────────────────────────────────────────
File:      samples/broken-supplier-feed.csv
Detected:  platform=shopify  delimiter=","  rows=6  bom=yes

Check Summary:
  • Barcode / Excel E+11 & Leading Zeros     3 issue(s)
  • Price & Margin Guardrails                6 issue(s)
  • Duplicate SKU / Handle Conflicts         2 issue(s)
  • UTF-8 BOM / Quotes / Column Alignment    3 issue(s)
  • CSV Formula Injection                    1 issue(s)
  • Images & Inventory Sanity                7 issue(s)

Detailed Findings:
  [WARN]  Line 1 ((column 1)) UTF8_BOM_DETECTED
          Value: "\\uFEFF"
          Why:   File starts with a UTF-8 BOM (EF BB BF)...
  [ERROR] Line 2 (Variant Barcode) BARCODE_SCIENTIFIC_NOTATION
          Value: "1.23457E+11"
          Why:   Excel scientific notation detected in barcode...
  [ERROR] Line 3 (Variant Barcode) BARCODE_LEADING_ZERO_LOST
          Value: "36000291452"
          Why:   Likely UPC-A barcode stripped of 1 leading zero(s) by Excel (passes GS1 Mod-10 as '036000291452').
  [ERROR] Line 3 (Variant Price) PRICE_ZERO
          Value: "0.00"
          Why:   Price is $0.00. Importing this row will list the product for free.
...
──────────────────────────────────────────────────────────
Result: 14 error(s), 8 warning(s) across 6 data row(s).
```

---

## 6 Preflight Diagnostic Categories

1. **Excel Barcode & SKU Corruption (`barcode`)**
   - Detects scientific notation (`1.23457E+11`, `8.91E+12`) in barcode and SKU columns.
   - Verifies GS1 Mod-10 check digits (GTIN-8, UPC-A 12, EAN-13, GTIN-14) and identifies stripped 1- or 2-digit leading zeros (`36000291452` → `036000291452`).
2. **Price & Margin Guardrails (`price`)**
   - Blocks `$0.00`, negative prices, blank prices on variant rows, and European comma decimals (`19,95` / `1.299,50`).
   - Flags `Compare At Price < Variant Price` and negative margin (`Variant Price < Cost per item`).
3. **Duplicate SKU & Handle / Variant Conflicts (`duplicates`)**
   - Flags duplicate SKUs across the entire sheet with original line numbers.
   - Catches duplicate Shopify `Handle + Option1/2/3 Value` collisions and missing handles.
4. **UTF-8 BOM, Quotes, Delimiters & Column Alignment (`encoding`)**
   - Detects UTF-8 BOM (`EF BB BF`) header pollution, European `;` semicolon delimiters, unclosed or malformed quotes, row column-count shifts from unescaped commas/newlines, and Latin-1/Windows-1252 mojibake (`Ã©`, `â€™`, `\uFFFD`).
5. **CSV Formula Injection (`security`)**
   - Detects cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` (OWASP CSV Injection / Excel DDE payloads) while avoiding false positives on legitimate negative numbers in numeric columns.
6. **Images & Inventory Sanity (`media_inventory`)**
   - Flags products missing primary images and rejects local file paths (`C:\...`, `file://`) or invalid URLs.
   - Catches negative inventory, non-integer stock (`12.5`, `In Stock`), blank inventory cells (which some importers coerce to `0`), and extreme stock values (`> 100,000`, often caused by a shifted barcode column).

---

## CLI Options & CI Usage

```bash
shopify-csv-preflight <file.csv> [options]

Options:
  --platform <auto|shopify|woocommerce>  Override schema detection (default: auto)
  --delimiter <char>                     Force delimiter (e.g., "," or ";")
  --json                                 Output machine-readable JSON report
  --strict                               Exit code 1 on warnings as well as errors
  --no-color                             Disable ANSI colors
  -v, --version                          Show version
  -h, --help                             Show help
```

### Exit Codes
- `0` — No errors found (and no warnings when `--strict` is set).
- `1` — One or more errors found (safe to wire into CI / automated supplier feed pipelines).
- `2` — Invalid CLI usage or file not found.

### Programmatic API (ESM)

```js
import fs from "node:fs";
import { runPreflight } from "./src/validators.mjs";

const csvBuffer = fs.readFileSync("./supplier-catalog.csv");
const report = runPreflight(csvBuffer, { filename: "supplier-catalog.csv" });

console.log({ passed: report.passed, errors: report.errorCount, warnings: report.warningCount });
```

---

## Prefer a browser tool with live before/after diff & one-click clean export?

If your merchandising or ops team prefers not to use the terminal—or also needs `.xlsx`/`.xls` parsing, European decimal auto-repair, 2D size-matrix expansion, and a visual **Before → After cell diff** with one-click clean CSV export (100% browser-local, no signup required)—try the free web preflight checker:

👉 **[RowLatch Free Browser CSV & Excel Preflight Checker](https://rowlatch.crisplo.com/free-csv-check?utm_source=github&utm_medium=readme&utm_campaign=shopify_csv_preflight)**

---

## Running Tests

Zero dependencies—runs natively with Node.js `>=18`:

```bash
node --test test/preflight.test.mjs
```

## License

MIT © 2026 Crisplo Studio
