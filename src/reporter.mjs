const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

const CATEGORY_LABELS = {
  barcode: "Barcode / Excel E+11 & Leading Zeros",
  price: "Price & Margin Guardrails",
  duplicates: "Duplicate SKU / Handle Conflicts",
  encoding: "UTF-8 BOM / Quotes / Column Alignment",
  security: "CSV Formula Injection",
  media_inventory: "Images & Inventory Sanity",
};

/**
 * Render a human-friendly terminal report.
 * @param {ReturnType<import("./validators.mjs").runPreflight>} report
 * @param {{ color?: boolean, maxIssues?: number }} [options]
 */
export function formatTerminalReport(report, options = {}) {
  const useColor = options.color !== false;
  const maxIssues = options.maxIssues ?? 100;
  const c = (code, str) => (useColor ? `${ANSI[code]}${str}${ANSI.reset}` : str);

  const lines = [];
  lines.push("");
  lines.push(c("bold", "Shopify / WooCommerce CSV Preflight Report"));
  lines.push(c("gray", "─".repeat(58)));
  lines.push(`File:      ${c("cyan", report.filename)}`);
  lines.push(
    `Detected:  platform=${c("bold", report.platform)}  delimiter=${JSON.stringify(report.delimiter)}  rows=${report.rowCount}  bom=${report.hasBom ? "yes" : "no"}`
  );
  lines.push("");

  // Category breakdown
  lines.push(c("bold", "Check Summary:"));
  for (const [key, label] of Object.entries(CATEGORY_LABELS)) {
    const count = report.byCategory[key] || 0;
    const badge = count === 0 ? c("green", "PASS") : c("yellow", `${count} issue(s)`);
    lines.push(`  • ${label.padEnd(40)} ${badge}`);
  }
  lines.push("");

  if (report.issues.length === 0) {
    lines.push(c("green", "✓ All preflight checks passed! Safe to proceed with catalog import."));
    lines.push("");
    return lines.join("\n");
  }

  lines.push(c("bold", "Detailed Findings:"));
  const shown = report.issues.slice(0, maxIssues);
  for (const issue of shown) {
    const sevBadge =
      issue.severity === "error" ? c("red", "[ERROR]") : c("yellow", "[WARN] ");
    const loc = c("cyan", `Line ${issue.row}`) + c("gray", ` (${issue.column})`);
    lines.push(`  ${sevBadge} ${loc} ${c("bold", issue.code)}`);
    lines.push(`          Value: ${c("gray", JSON.stringify(issue.value))}`);
    lines.push(`          Why:   ${issue.message}`);
    lines.push(`          Fix:   ${c("dim", issue.fix)}`);
  }

  if (report.issues.length > maxIssues) {
    lines.push(
      c("gray", `  ... and ${report.issues.length - maxIssues} more issue(s). Run with --json for full output.`)
    );
  }

  lines.push("");
  lines.push(c("gray", "─".repeat(58)));
  const summaryColor = report.errorCount > 0 ? "red" : "yellow";
  lines.push(
    c(
      summaryColor,
      `Result: ${report.errorCount} error(s), ${report.warningCount} warning(s) across ${report.rowCount} data row(s).`
    )
  );
  if (report.errorCount > 0) {
    lines.push(
      c(
        "dim",
        "Tip: Prefer a browser-local before/after diff & one-click clean export? https://rowlatch.crisplo.com/free-csv-check"
      )
    );
  }
  lines.push("");
  return lines.join("\n");
}
