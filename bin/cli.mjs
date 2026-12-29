#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runPreflight } from "../src/validators.mjs";
import { formatTerminalReport } from "../src/reporter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")
);

function printHelp() {
  console.log(`
shopify-csv-preflight v${pkg.version}
Zero-dependency preflight validator for Shopify & WooCommerce supplier CSVs.

Usage:
  shopify-csv-preflight <file.csv> [options]
  npx -y github:ww1049282751/shopify-csv-preflight <file.csv>

Options:
  --platform <auto|shopify|woocommerce>  Override schema detection (default: auto)
  --delimiter <char>                     Force delimiter (e.g., "," or ";")
  --json                                 Output machine-readable JSON report
  --strict                               Exit with code 1 on warnings as well as errors
  --no-color                             Disable ANSI colors
  -v, --version                          Show version
  -h, --help                             Show this help

Checks performed:
  1. Excel scientific notation (1.23E+11) & stripped leading zeros in barcodes/SKUs
  2. $0.00 / negative / blank / EU comma-decimal (19,95) prices & margin inversion
  3. Duplicate SKUs & duplicate Shopify Handle + Option variant collisions
  4. UTF-8 BOM header drift, malformed/unclosed quotes, column shifts & mojibake
  5. CSV formula injection (=, +, -, @) payloads
  6. Missing/broken image URLs & negative/blank/extreme inventory anomalies
`);
}

function parseArgs(argv) {
  const opts = {
    file: null,
    platform: "auto",
    delimiter: undefined,
    json: false,
    strict: false,
    color: !process.env.NO_COLOR && Boolean(process.stdout.isTTY),
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--no-color") {
      opts.color = false;
    } else if (arg === "--color") {
      opts.color = true;
    } else if (arg === "--platform") {
      opts.platform = argv[++i] || "auto";
    } else if (arg === "--delimiter") {
      opts.delimiter = argv[++i];
    } else if (!arg.startsWith("-") && !opts.file) {
      opts.file = arg;
    } else {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) {
    console.log(pkg.version);
    process.exit(0);
  }
  if (opts.help || !opts.file) {
    printHelp();
    process.exit(opts.help ? 0 : 2);
  }

  const resolvedPath = path.resolve(process.cwd(), opts.file);
  if (!fs.existsSync(resolvedPath)) {
    console.error(`File not found: ${resolvedPath}`);
    process.exit(2);
  }

  const buf = fs.readFileSync(resolvedPath);
  const report = runPreflight(buf, {
    filename: opts.file,
    platform: opts.platform,
    delimiter: opts.delimiter,
  });

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTerminalReport(report, { color: opts.color }));
  }

  const failed = report.errorCount > 0 || (opts.strict && report.warningCount > 0);
  process.exit(failed ? 1 : 0);
}

main();
