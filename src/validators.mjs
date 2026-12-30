import { parseCsvWithDiagnostics } from "./csv-parser.mjs";

const SCIENTIFIC_NOTATION_RE = /^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/;
const PURE_DIGITS_RE = /^\d+$/;
const STRICT_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;
const EU_DECIMAL_RE = /^-?\d{1,3}(?:\.\d{3})*,\d{1,2}$|^-?\d+,\d{1,2}$/;
const US_PRICE_RE = /^[$£€¥]?\s*-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?$/;
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const HTTP_URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const UNREACHABLE_IMAGE_HOST_RE =
  /^https?:\/\/(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[^/\s]+\.(?:local|internal|localhost|invalid))(?::\d+)?(?:\/|$)/i;
const CLOUD_VIEWER_IMAGE_RE =
  /^https?:\/\/(?:drive\.google\.com\/file\/d\/|www\.dropbox\.com\/s\/[^\s]*[?&]dl=0\b|www\.dropbox\.com\/scl\/fi\/[^\s]*[?&]dl=0\b)/i;

const COLUMN_ALIASES = {
  handle: ["handle", "product handle", "slug"],
  title: ["title", "name", "product name", "product title"],
  sku: ["variant sku", "sku", "product sku", "item sku", "supplier sku"],
  barcode: [
    "variant barcode",
    "barcode",
    "upc",
    "ean",
    "gtin",
    "gtin, upc, ean, or isbn",
    "isbn",
  ],
  price: ["variant price", "regular price", "price", "retail price", "msrp"],
  salePrice: ["sale price"],
  compareAtPrice: ["variant compare at price", "compare at price"],
  cost: ["cost per item", "unit cost", "wholesale cost", "cost"],
  inventory: [
    "variant inventory qty",
    "stock",
    "inventory qty",
    "inventory quantity",
    "quantity",
    "qty",
    "stock quantity",
  ],
  image: ["image src", "variant image", "images", "image url", "main image"],
  option1Name: ["option1 name", "attribute 1 name"],
  option2Name: ["option2 name", "attribute 2 name"],
  option3Name: ["option3 name", "attribute 3 name"],
  option1: ["option1 value", "attribute 1 value(s)"],
  option2: ["option2 value", "attribute 2 value(s)"],
  option3: ["option3 value", "attribute 3 value(s)"],
  type: ["type", "product type"],
  published: ["published"],
};

/**
 * GS1 Mod-10 check digit validation for GTIN-8, UPC-A (12), EAN-13, GTIN-14.
 * @param {string} code
 * @returns {boolean}
 */
export function isValidGs1CheckDigit(code) {
  if (!PURE_DIGITS_RE.test(code)) return false;
  if (![8, 12, 13, 14].includes(code.length)) return false;

  const digits = code.split("").map((d) => Number(d));
  const checkDigit = digits[digits.length - 1];
  let sum = 0;
  for (let i = digits.length - 2, pos = 1; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 1 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

/**
 * Resolve normalized column names from CSV headers.
 * @param {string[]} headers
 */
export function resolveColumns(headers) {
  const lowerToHeader = new Map();
  for (const h of headers) {
    const norm = h.trim().toLowerCase();
    if (!lowerToHeader.has(norm)) {
      lowerToHeader.set(norm, h);
    }
  }

  const resolved = {};
  for (const [role, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      if (lowerToHeader.has(alias)) {
        resolved[role] = lowerToHeader.get(alias);
        break;
      }
    }
  }

  // Collect all image columns (Shopify has both Image Src and Variant Image)
  resolved.imageColumns = headers.filter((h) =>
    COLUMN_ALIASES.image.includes(h.trim().toLowerCase())
  );

  // Detect platform heuristically
  let platform = "generic";
  if (resolved.handle || lowerToHeader.has("variant sku") || lowerToHeader.has("variant price")) {
    platform = "shopify";
  } else if (lowerToHeader.has("regular price") || lowerToHeader.has("images") || lowerToHeader.has("stock")) {
    platform = "woocommerce";
  }
  resolved.detectedPlatform = platform;
  return resolved;
}

/**
 * Parse a price cell with EU comma-decimal detection.
 * @param {string} raw
 */
function inspectPrice(raw) {
  const trimmed = raw.trim();
  if (trimmed === "") return { kind: "empty", numeric: null };

  const withoutCurrency = trimmed.replace(/^[$£€¥]\s*/, "").replace(/\s*[$£€¥]$/, "");
  if (EU_DECIMAL_RE.test(withoutCurrency)) {
    const normalized = Number(withoutCurrency.replace(/\./g, "").replace(",", "."));
    return { kind: "eu_comma", numeric: Number.isFinite(normalized) ? normalized : null };
  }

  if (US_PRICE_RE.test(trimmed)) {
    const cleaned = trimmed.replace(/[$£€¥,\s]/g, "");
    const numeric = Number(cleaned);
    if (!Number.isFinite(numeric)) return { kind: "invalid", numeric: null };
    if (numeric < 0) return { kind: "negative", numeric };
    if (numeric === 0) return { kind: "zero", numeric: 0 };
    return { kind: "ok", numeric };
  }

  return { kind: "invalid", numeric: null };
}

/**
 * Determine whether a Shopify CSV row is an image-only continuation row.
 */
function isShopifyImageContinuationRow(map, cols) {
  const hasHandle = Boolean(cols.handle && (map[cols.handle] || "").trim());
  const hasImage = Boolean(cols.image && (map[cols.image] || "").trim());
  const hasSku = Boolean(cols.sku && (map[cols.sku] || "").trim());
  const hasPrice = Boolean(cols.price && (map[cols.price] || "").trim());
  const hasTitle = Boolean(cols.title && (map[cols.title] || "").trim());
  const hasOpt1 = Boolean(cols.option1 && (map[cols.option1] || "").trim());
  return hasHandle && hasImage && !hasSku && !hasPrice && !hasTitle && !hasOpt1;
}

/**
 * Run all 6 preflight diagnostic categories on a CSV buffer or string.
 * @param {Buffer|string} input
 * @param {{ platform?: 'auto'|'shopify'|'woocommerce', delimiter?: string, filename?: string }} [options]
 */
export function runPreflight(input, options = {}) {
  const parsed = parseCsvWithDiagnostics(input, { delimiter: options.delimiter });
  const issues = [...parsed.structuralIssues];
  const cols = resolveColumns(parsed.headers);
  const platform =
    options.platform && options.platform !== "auto"
      ? options.platform
      : cols.detectedPlatform;

  const seenSkus = new Map(); // normalizedSku -> { raw, row }
  const seenVariantKeys = new Map(); // handle|opt1|opt2|opt3 -> row
  const handleHasImage = new Map(); // handle -> boolean
  const handleFirstRow = new Map(); // handle -> rowNumber
  const handleOptions = new Map(); // handleLower -> { opt1Name, opt2Name, opt3Name }
  const seenHandleOrder = new Set(); // handles already closed by switching to another handle
  let activeHandleLower = null;
  const nonContiguousReported = new Set();

  const numericColumns = new Set(
    [cols.price, cols.salePrice, cols.compareAtPrice, cols.cost, cols.inventory].filter(Boolean)
  );

  for (const record of parsed.records) {
    const { lineNumber: row, map, values } = record;
    const isImageOnlyRow = platform === "shopify" && isShopifyImageContinuationRow(map, cols);

    const handle = cols.handle ? (map[cols.handle] || "").trim() : "";
    const sku = cols.sku ? (map[cols.sku] || "").trim() : "";
    const barcode = cols.barcode ? (map[cols.barcode] || "").trim() : "";

    if (handle) {
      const handleLower = handle.toLowerCase();
      if (!handleFirstRow.has(handle)) {
        handleFirstRow.set(handle, row);
        handleHasImage.set(handle, false);
      }
      for (const imgCol of cols.imageColumns) {
        if ((map[imgCol] || "").trim()) {
          handleHasImage.set(handle, true);
        }
      }

      // Detect non-contiguous Shopify Handle blocks (causes silent variant overwrite/drop)
      if (platform === "shopify") {
        if (activeHandleLower !== null && activeHandleLower !== handleLower) {
          seenHandleOrder.add(activeHandleLower);
        }
        if (seenHandleOrder.has(handleLower) && !nonContiguousReported.has(handleLower)) {
          nonContiguousReported.add(handleLower);
          issues.push({
            code: "NON_CONTIGUOUS_HANDLE",
            category: "duplicates",
            severity: "error",
            row,
            column: cols.handle,
            value: handle,
            message: `Handle '${handle}' reappears after another product's rows (first seen on line ${handleFirstRow.get(handle)}). Shopify requires all variants of a product Handle to be grouped in consecutive rows—non-contiguous rows cause silent variant overwrites or dropped options.`,
            fix: "Sort or group all rows sharing the same Handle contiguously before importing into Shopify.",
          });
        }
        activeHandleLower = handleLower;

        if (!handleOptions.has(handleLower)) {
          handleOptions.set(handleLower, {
            opt1Name: cols.option1Name ? (map[cols.option1Name] || "").trim() : "",
            opt2Name: cols.option2Name ? (map[cols.option2Name] || "").trim() : "",
            opt3Name: cols.option3Name ? (map[cols.option3Name] || "").trim() : "",
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 1. Barcode & SKU Excel Scientific Notation / Stripped Leading Zeros
    // ------------------------------------------------------------------
    if (barcode) {
      if (SCIENTIFIC_NOTATION_RE.test(barcode)) {
        issues.push({
          code: "BARCODE_SCIENTIFIC_NOTATION",
          category: "barcode",
          severity: "error",
          row,
          column: cols.barcode,
          value: barcode,
          message:
            "Excel scientific notation detected in barcode. Trailing digits have already been rounded away and cannot be reconstructed safely.",
          fix: "Re-export from the original supplier file without opening/saving in Excel, or format the barcode column as Text before import.",
        });
      } else if (PURE_DIGITS_RE.test(barcode)) {
        if ((barcode.length === 11 || barcode.length === 10) && isValidGs1CheckDigit(barcode.padStart(12, "0"))) {
          const recovered = barcode.padStart(12, "0");
          const missingZeros = 12 - barcode.length;
          issues.push({
            code: "BARCODE_LEADING_ZERO_LOST",
            category: "barcode",
            severity: "error",
            row,
            column: cols.barcode,
            value: barcode,
            message: `Likely UPC-A barcode stripped of ${missingZeros} leading zero(s) by Excel (passes GS1 Mod-10 as '${recovered}').`,
            fix: `Restore leading zero(s) to '${recovered}' and store the column as text.`,
          });
        } else if (barcode.length === 12 && !isValidGs1CheckDigit(barcode) && isValidGs1CheckDigit("0" + barcode)) {
          issues.push({
            code: "BARCODE_LEADING_ZERO_LOST",
            category: "barcode",
            severity: "error",
            row,
            column: cols.barcode,
            value: barcode,
            message: `12-digit barcode fails UPC-A Mod-10 but passes EAN-13 as '0${barcode}' (stripped leading zero).`,
            fix: `Restore leading zero to '0${barcode}' and store as text.`,
          });
        } else if ([8, 12, 13, 14].includes(barcode.length) && !isValidGs1CheckDigit(barcode)) {
          issues.push({
            code: "BARCODE_INVALID_CHECKSUM",
            category: "barcode",
            severity: "warn",
            row,
            column: cols.barcode,
            value: barcode,
            message: `Barcode '${barcode}' fails GS1 Mod-10 check digit validation (possible typo or truncated digit).`,
            fix: "Verify this GTIN/UPC/EAN against the supplier's master sheet before publishing to Google Shopping or POS.",
          });
        }
      }
    }

    if (sku && SCIENTIFIC_NOTATION_RE.test(sku)) {
      issues.push({
        code: "SKU_SCIENTIFIC_NOTATION",
        category: "barcode",
        severity: "error",
        row,
        column: cols.sku,
        value: sku,
        message: "Excel scientific notation detected in SKU column. Will break SKU matching and create duplicate variants.",
        fix: "Restore the original SKU string from the untouched supplier workbook.",
      });
    }

    // ------------------------------------------------------------------
    // 2. Price Guardrails ($0.00, Negative, Blank, EU Comma Decimal)
    // ------------------------------------------------------------------
    if (cols.price && !isImageOnlyRow) {
      const rawPrice = map[cols.price] ?? "";
      const pInfo = inspectPrice(rawPrice);

      if (pInfo.kind === "zero") {
        issues.push({
          code: "PRICE_ZERO",
          category: "price",
          severity: "error",
          row,
          column: cols.price,
          value: rawPrice,
          message: "Price is $0.00. Importing this row will list the product for free.",
          fix: "Set a valid retail price or remove discontinued placeholder rows before import.",
        });
      } else if (pInfo.kind === "negative") {
        issues.push({
          code: "PRICE_NEGATIVE",
          category: "price",
          severity: "error",
          row,
          column: cols.price,
          value: rawPrice,
          message: "Negative price detected.",
          fix: "Replace with a positive retail price.",
        });
      } else if (pInfo.kind === "empty") {
        issues.push({
          code: "PRICE_EMPTY",
          category: "price",
          severity: "error",
          row,
          column: cols.price,
          value: "(blank)",
          message: "Price cell is blank on a product/variant row.",
          fix: "Fill in the retail price or exclude this row so your importer does not default it to 0.",
        });
      } else if (pInfo.kind === "eu_comma") {
        issues.push({
          code: "PRICE_EU_COMMA_DECIMAL",
          category: "price",
          severity: "error",
          row,
          column: cols.price,
          value: rawPrice,
          message: `European comma-decimal price ('${rawPrice.trim()}') detected. Standard Shopify/WooCommerce importers either drop it to 0 or multiply it 100x.`,
          fix: `Convert '${rawPrice.trim()}' to dot-decimal '${pInfo.numeric?.toFixed(2)}'.`,
        });
      } else if (pInfo.kind === "invalid") {
        issues.push({
          code: "PRICE_INVALID_FORMAT",
          category: "price",
          severity: "error",
          row,
          column: cols.price,
          value: rawPrice,
          message: `Unparseable price value '${rawPrice.trim()}'.`,
          fix: "Use a plain numeric value like 24.99 without text labels.",
        });
      }

      // Cross-check Compare At Price & Cost per item
      if (pInfo.numeric !== null && pInfo.numeric > 0) {
        if (cols.compareAtPrice && (map[cols.compareAtPrice] || "").trim()) {
          const cmp = inspectPrice(map[cols.compareAtPrice]);
          if (cmp.numeric !== null && cmp.numeric > 0 && cmp.numeric < pInfo.numeric) {
            issues.push({
              code: "PRICE_COMPARE_BELOW_SALE",
              category: "price",
              severity: "warn",
              row,
              column: cols.compareAtPrice,
              value: `${map[cols.compareAtPrice]} < ${rawPrice}`,
              message: "Compare-at price is lower than the selling price.",
              fix: "Swap columns or clear Compare At Price so storefront strike-through badges render properly.",
            });
          }
        }
        if (cols.cost && (map[cols.cost] || "").trim()) {
          const cost = inspectPrice(map[cols.cost]);
          if (cost.numeric !== null && cost.numeric > pInfo.numeric) {
            issues.push({
              code: "PRICE_BELOW_COST",
              category: "price",
              severity: "warn",
              row,
              column: cols.price,
              value: `price ${rawPrice} < cost ${map[cols.cost]}`,
              message: "Negative margin: retail price is lower than unit cost.",
              fix: "Double-check if wholesale cost and retail price columns were swapped.",
            });
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 3. Duplicate SKU & Duplicate Variant / Handle Conflicts
    // ------------------------------------------------------------------
    if (sku) {
      const skuKey = sku.toLowerCase();
      if (seenSkus.has(skuKey)) {
        const first = seenSkus.get(skuKey);
        issues.push({
          code: "DUPLICATE_SKU",
          category: "duplicates",
          severity: "error",
          row,
          column: cols.sku,
          value: sku,
          message: `Duplicate SKU '${sku}' (first seen on line ${first.row}). Importers will overwrite stock/price unpredictably or fail.`,
          fix: "Deduplicate or assign distinct variant SKUs before import.",
        });
      } else {
        seenSkus.set(skuKey, { raw: sku, row });
      }
    }

    if (handle && !isImageOnlyRow) {
      const opt1 = cols.option1 ? (map[cols.option1] || "").trim().toLowerCase() : "";
      const opt2 = cols.option2 ? (map[cols.option2] || "").trim().toLowerCase() : "";
      const opt3 = cols.option3 ? (map[cols.option3] || "").trim().toLowerCase() : "";

      if (platform === "shopify") {
        const declared = handleOptions.get(handle.toLowerCase());
        if (declared) {
          if (declared.opt1Name && !opt1 && cols.option1) {
            issues.push({
              code: "MISSING_OPTION_VALUE",
              category: "duplicates",
              severity: "error",
              row,
              column: cols.option1,
              value: `${handle} (${declared.opt1Name}: blank)`,
              message: `Parent product '${handle}' declares Option1 Name '${declared.opt1Name}', but this variant row has a blank Option1 Value. Shopify will reject or silently drop this variant.`,
              fix: `Fill in a non-empty Option1 Value for '${declared.opt1Name}' (or 'Default Title' for single-variant products).`,
            });
          }
          if (declared.opt2Name && !opt2 && cols.option2) {
            issues.push({
              code: "MISSING_OPTION_VALUE",
              category: "duplicates",
              severity: "error",
              row,
              column: cols.option2,
              value: `${handle} (${declared.opt2Name}: blank)`,
              message: `Parent product '${handle}' declares Option2 Name '${declared.opt2Name}', but this variant row has a blank Option2 Value.`,
              fix: `Fill in Option2 Value for '${declared.opt2Name}' on every variant row under '${handle}'.`,
            });
          }
          if (declared.opt3Name && !opt3 && cols.option3) {
            issues.push({
              code: "MISSING_OPTION_VALUE",
              category: "duplicates",
              severity: "error",
              row,
              column: cols.option3,
              value: `${handle} (${declared.opt3Name}: blank)`,
              message: `Parent product '${handle}' declares Option3 Name '${declared.opt3Name}', but this variant row has a blank Option3 Value.`,
              fix: `Fill in Option3 Value for '${declared.opt3Name}' on every variant row under '${handle}'.`,
            });
          }
        }
      }

      if (opt1 || opt2 || opt3) {
        const variantKey = `${handle.toLowerCase()}|${opt1}|${opt2}|${opt3}`;
        if (seenVariantKeys.has(variantKey)) {
          issues.push({
            code: "DUPLICATE_VARIANT_OPTIONS",
            category: "duplicates",
            severity: "error",
            row,
            column: cols.handle,
            value: `${handle} (${[opt1, opt2, opt3].filter(Boolean).join(" / ")})`,
            message: `Duplicate Handle + Option combination already defined on line ${seenVariantKeys.get(variantKey)}. Shopify rejects duplicate variants under the same handle.`,
            fix: "Make Option1/2/3 values unique per handle or merge the duplicate row.",
          });
        } else {
          seenVariantKeys.set(variantKey, row);
        }
      }
    } else if (cols.handle && !handle) {
      issues.push({
        code: "MISSING_HANDLE",
        category: "duplicates",
        severity: "error",
        row,
        column: cols.handle,
        value: "(blank)",
        message: "Missing required Handle on row. Shopify cannot attach this variant to a product.",
        fix: "Populate the parent product Handle (lowercase slug).",
      });
    }

    // ------------------------------------------------------------------
    // 5. CSV Formula Injection (=, +, -, @, \t, \r)
    // ------------------------------------------------------------------
    for (let c = 0; c < parsed.headers.length; c++) {
      const colName = parsed.headers[c];
      const cellVal = values[c] ?? "";
      if (!cellVal) continue;
      if (!FORMULA_TRIGGER_RE.test(cellVal)) continue;

      // Ignore legitimate negative numbers in numeric columns (already validated above)
      if (numericColumns.has(colName) && STRICT_NUMBER_RE.test(cellVal.trim())) {
        continue;
      }

      const firstChar = cellVal[0];
      const isHighRiskFormula =
        firstChar === "=" ||
        firstChar === "@" ||
        /^[+-](?:cmd|sum|hyper|import|webservice|\d+\s*[+\-*/])/i.test(cellVal) ||
        cellVal.includes("|");

      issues.push({
        code: "CSV_FORMULA_INJECTION",
        category: "security",
        severity: isHighRiskFormula ? "error" : "warn",
        row,
        column: colName,
        value: cellVal.slice(0, 48),
        message: `Cell starts with '${firstChar === "\t" ? "\\t" : firstChar === "\r" ? "\\r" : firstChar}', which Excel/Sheets may evaluate as a formula (CSV Injection / DDE risk).`,
        fix: "Neutralize untrusted formula prefixes on export or strip unexpected leading operators.",
      });
    }

    // ------------------------------------------------------------------
    // 6. Missing / Invalid Images & Inventory Anomalies
    // ------------------------------------------------------------------
    for (const imgCol of cols.imageColumns) {
      const imgRaw = (map[imgCol] || "").trim();
      if (!imgRaw) continue;
      // WooCommerce allows comma-separated image URLs in a single cell
      const urls =
        imgCol.toLowerCase() === "images"
          ? imgRaw.split(",").map((u) => u.trim()).filter(Boolean)
          : [imgRaw];
      for (const u of urls) {
        if (!HTTP_URL_RE.test(u)) {
          issues.push({
            code: "INVALID_IMAGE_URL",
            category: "media_inventory",
            severity: "error",
            row,
            column: imgCol,
            value: u.slice(0, 60),
            message: "Invalid image URL (must be a publicly reachable http:// or https:// URL without spaces).",
            fix: "Replace local file paths, relative paths, or unencoded spaces with a valid HTTPS image URL.",
          });
        } else if (UNREACHABLE_IMAGE_HOST_RE.test(u)) {
          issues.push({
            code: "IMAGE_URL_UNREACHABLE_HOST",
            category: "media_inventory",
            severity: "error",
            row,
            column: imgCol,
            value: u.slice(0, 60),
            message: "Image URL points to localhost, a private IP, or a non-public host. Shopify/WooCommerce servers will fail to fetch it (404 / connection refused).",
            fix: "Host the image on a public CDN or Shopify Files and update Image Src to the public HTTPS URL.",
          });
        } else if (CLOUD_VIEWER_IMAGE_RE.test(u)) {
          issues.push({
            code: "IMAGE_URL_NOT_DIRECT_DOWNLOAD",
            category: "media_inventory",
            severity: "error",
            row,
            column: imgCol,
            value: u.slice(0, 60),
            message: "Image URL is a Google Drive / Dropbox HTML preview page rather than a direct image file. Shopify's image fetcher receives HTML instead of JPEG/PNG and drops the image.",
            fix: "Use a direct image CDN link (or change Dropbox ?dl=0 to ?raw=1; upload Google Drive images to Shopify Files).",
          });
        }
      }
    }

    if (cols.inventory && !isImageOnlyRow) {
      const rawQty = (map[cols.inventory] ?? "").trim();
      if (rawQty === "") {
        issues.push({
          code: "INVENTORY_BLANK_RISK",
          category: "media_inventory",
          severity: "warn",
          row,
          column: cols.inventory,
          value: "(blank)",
          message: "Blank inventory cell. Some importers coerce blank quantities to 0 and silently set live products out of stock.",
          fix: "Use explicit '0' only for out-of-stock SKUs, or remove the inventory column when doing price-only updates.",
        });
      } else if (!/^-?\d+$/.test(rawQty)) {
        issues.push({
          code: "INVENTORY_NON_INTEGER",
          category: "media_inventory",
          severity: "error",
          row,
          column: cols.inventory,
          value: rawQty,
          message: `Inventory quantity '${rawQty}' is not a whole integer.`,
          fix: "Convert to an integer (e.g., 25) instead of decimals or text labels like 'In Stock'.",
        });
      } else {
        const qty = Number(rawQty);
        if (qty < 0) {
          issues.push({
            code: "INVENTORY_NEGATIVE",
            category: "media_inventory",
            severity: "error",
            row,
            column: cols.inventory,
            value: rawQty,
            message: `Negative inventory (${qty}) detected.`,
            fix: "Clamp to 0 unless your store intentionally tracks oversold backorders.",
          });
        } else if (qty > 100000) {
          issues.push({
            code: "INVENTORY_EXTREME_VALUE",
            category: "media_inventory",
            severity: "warn",
            row,
            column: cols.inventory,
            value: rawQty,
            message: `Unusually huge inventory (${qty})—often caused by a barcode or SKU shifting into the quantity column.`,
            fix: "Confirm column alignment before overwriting store stock.",
          });
        }
      }
    }
  }

  // Post-pass: flag handles / WooCommerce products completely missing images
  if (cols.imageColumns.length > 0) {
    if (cols.handle) {
      for (const [handle, hasImg] of handleHasImage.entries()) {
        if (!hasImg) {
          issues.push({
            code: "MISSING_PRODUCT_IMAGE",
            category: "media_inventory",
            severity: "warn",
            row: handleFirstRow.get(handle),
            column: cols.imageColumns[0],
            value: handle,
            message: `Product '${handle}' has no image URL on any of its rows.`,
            fix: "Add an HTTPS primary image URL so the product does not publish with a blank placeholder.",
          });
        }
      }
    } else {
      for (const record of parsed.records) {
        const hasAnyImg = cols.imageColumns.some((c) => Boolean((record.map[c] || "").trim()));
        if (!hasAnyImg) {
          issues.push({
            code: "MISSING_PRODUCT_IMAGE",
            category: "media_inventory",
            severity: "warn",
            row: record.lineNumber,
            column: cols.imageColumns[0],
            value: (cols.sku ? record.map[cols.sku] : "") || `row ${record.lineNumber}`,
            message: "Product row is missing an image URL.",
            fix: "Add a valid HTTPS image URL before publishing.",
          });
        }
      }
    }
  }

  // Sort issues by line number then severity (errors first)
  issues.sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return a.code.localeCompare(b.code);
  });

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warn").length;

  const byCategory = {
    barcode: 0,
    price: 0,
    duplicates: 0,
    encoding: 0,
    security: 0,
    media_inventory: 0,
  };
  for (const issue of issues) {
    if (Object.prototype.hasOwnProperty.call(byCategory, issue.category)) {
      byCategory[issue.category]++;
    }
  }

  return {
    filename: options.filename || "<input>",
    platform,
    delimiter: parsed.delimiter,
    hasBom: parsed.hasBom,
    headers: parsed.headers,
    rowCount: parsed.records.length,
    errorCount,
    warningCount,
    passed: errorCount === 0,
    byCategory,
    issues,
  };
}
