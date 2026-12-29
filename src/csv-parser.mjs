/**
 * RFC 4180 compliant streaming-friendly CSV parser with structural diagnostics.
 * Zero external dependencies.
 */

const MOJIBAKE_PATTERNS = [
  /\uFFFD/, // Unicode replacement char
  /Ã[\x80-\xBF]/, // UTF-8 interpreted as Latin-1 (e.g., Ã©, Ã¶, Ã¼)
  /â€[™“”–—]/, // Smart punctuation mojibake
  /Â[£€¥©®°±·]/, // Currency/symbol mojibake
];

/**
 * Detect most likely field delimiter from the header line (outside quotes).
 * @param {string} text
 * @returns {string}
 */
export function detectDelimiter(text) {
  const firstNewline = text.search(/\r?\n/);
  const headerLine = firstNewline === -1 ? text : text.slice(0, firstNewline);
  const candidates = [",", ";", "\t"];
  const counts = { ",": 0, ";": 0, "\t": 0 };

  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) {
      counts[ch]++;
    }
  }

  let best = ",";
  let max = counts[","];
  for (const delim of candidates) {
    if (counts[delim] > max) {
      max = counts[delim];
      best = delim;
    }
  }
  return best;
}

/**
 * Parse raw CSV buffer or UTF-8 string and collect structural issues.
 * @param {Buffer|string} input
 * @param {{ delimiter?: string }} [options]
 */
export function parseCsvWithDiagnostics(input, options = {}) {
  const structuralIssues = [];
  let hasBom = false;
  let text = "";

  if (Buffer.isBuffer(input)) {
    if (input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf) {
      hasBom = true;
      text = input.subarray(3).toString("utf8");
    } else {
      text = input.toString("utf8");
      if (text.startsWith("\uFEFF")) {
        hasBom = true;
        text = text.slice(1);
      }
    }
  } else {
    text = String(input ?? "");
    if (text.startsWith("\uFEFF")) {
      hasBom = true;
      text = text.slice(1);
    }
  }

  if (hasBom) {
    structuralIssues.push({
      code: "UTF8_BOM_DETECTED",
      category: "encoding",
      severity: "warn",
      row: 1,
      column: "(column 1)",
      value: "\\uFEFF",
      message:
        "File starts with a UTF-8 BOM (EF BB BF). Many strict importers read column 1 as '\\uFEFFHandle' or '\\uFEFFSKU' and fail to match products.",
      fix: "Strip the UTF-8 BOM before uploading to Shopify/WooCommerce APIs or custom scripts (parsed with BOM stripped for remaining checks).",
    });
  }

  const delimiter = options.delimiter || detectDelimiter(text);
  if (delimiter === ";") {
    structuralIssues.push({
      code: "SEMICOLON_DELIMITER_DETECTED",
      category: "encoding",
      severity: "warn",
      row: 1,
      column: "(file)",
      value: ";",
      message:
        "Semicolon (;) delimiter detected (common in European Excel exports). Shopify's native CSV importer requires comma (,) delimiters.",
      fix: "Convert delimiter from ';' to ',' and normalize decimal commas (e.g., '19,95' -> '19.95') before importing to Shopify.",
    });
  }

  const rows = [];
  let currentRow = [];
  let currentField = "";
  let inQuotes = false;
  let fieldStarted = false;
  let rowStartLine = 1;
  let currentLine = 1;
  let quoteErrorReportedOnRow = false;

  const pushRow = () => {
    currentRow.push(currentField);
    const isCompletelyEmpty = currentRow.length === 1 && currentRow[0] === "";
    if (!isCompletelyEmpty) {
      rows.push({
        lineNumber: rowStartLine,
        values: currentRow,
      });
    }
    currentRow = [];
    currentField = "";
    fieldStarted = false;
    quoteErrorReportedOnRow = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
          const next = text[i + 1];
          if (
            next !== undefined &&
            next !== delimiter &&
            next !== "\r" &&
            next !== "\n" &&
            !quoteErrorReportedOnRow
          ) {
            quoteErrorReportedOnRow = true;
            structuralIssues.push({
              code: "MALFORMED_QUOTE",
              category: "encoding",
              severity: "error",
              row: rowStartLine,
              column: `col ${currentRow.length + 1}`,
              value: currentField.slice(0, 40),
              message: `Unexpected character '${next}' immediately after closing quote on line ${currentLine}.`,
              fix: 'Escape internal double quotes as "" (RFC 4180) so columns do not shift.',
            });
          }
        }
      } else {
        if (ch === "\n") currentLine++;
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (!fieldStarted && currentField.length === 0) {
        inQuotes = true;
        fieldStarted = true;
      } else {
        if (!quoteErrorReportedOnRow) {
          quoteErrorReportedOnRow = true;
          structuralIssues.push({
            code: "MALFORMED_QUOTE",
            category: "encoding",
            severity: "error",
            row: rowStartLine,
            column: `col ${currentRow.length + 1}`,
            value: (currentField + ch).slice(0, 40),
            message: `Unescaped double quote inside unquoted field on line ${currentLine}.`,
            fix: 'Wrap the field in double quotes and double any internal quotes (e.g., 12"" monitor).',
          });
        }
        currentField += ch;
      }
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = "";
      fieldStarted = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i++;
      }
      pushRow();
      currentLine++;
      rowStartLine = currentLine;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    structuralIssues.push({
      code: "UNCLOSED_QUOTE",
      category: "encoding",
      severity: "error",
      row: rowStartLine,
      column: `col ${currentRow.length + 1}`,
      value: currentField.slice(0, 40),
      message: `Unclosed quoted field starting at line ${rowStartLine}. Subsequent rows were swallowed into this cell.`,
      fix: "Close the dangling double quote or re-export with RFC 4180 quoting.",
    });
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    pushRow();
  }

  if (rows.length === 0) {
    return {
      headers: [],
      records: [],
      delimiter,
      hasBom,
      structuralIssues,
    };
  }

  const headers = rows[0].values.map((h) => h.trim());
  const expectedCols = headers.length;
  const records = [];

  for (let r = 1; r < rows.length; r++) {
    const entry = rows[r];
    if (entry.values.length !== expectedCols) {
      structuralIssues.push({
        code: "COLUMN_COUNT_MISMATCH",
        category: "encoding",
        severity: "error",
        row: entry.lineNumber,
        column: "(row)",
        value: `${entry.values.length} cols (expected ${expectedCols})`,
        message: `Row has ${entry.values.length} columns instead of header's ${expectedCols}. Usually caused by an unescaped comma or broken newline.`,
        fix: "Check for unquoted commas or stray line breaks in product descriptions/titles.",
      });
    }

    // Check mojibake on individual cells
    for (let c = 0; c < entry.values.length; c++) {
      const val = entry.values[c];
      if (!val) continue;
      if (MOJIBAKE_PATTERNS.some((re) => re.test(val))) {
        structuralIssues.push({
          code: "MOJIBAKE_DETECTED",
          category: "encoding",
          severity: "warn",
          row: entry.lineNumber,
          column: headers[c] || `col ${c + 1}`,
          value: val.slice(0, 48),
          message: "Garbled encoding / mojibake sequence detected (UTF-8 saved as Latin-1 or Windows-1252).",
          fix: "Re-save the original supplier file as clean UTF-8 without re-encoding already-corrupted text.",
        });
      }
    }

    const rowMap = {};
    for (let c = 0; c < expectedCols; c++) {
      rowMap[headers[c]] = entry.values[c] ?? "";
    }
    records.push({
      lineNumber: entry.lineNumber,
      values: entry.values,
      map: rowMap,
    });
  }

  return {
    headers,
    records,
    delimiter,
    hasBom,
    structuralIssues,
  };
}
