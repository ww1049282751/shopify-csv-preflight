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
  shopify-csv-preflight <file.csv | dir> [more-files...] [options]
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
  3. Duplicate SKUs, non-contiguous Handles, missing Option values & variant collisions
  4. UTF-8 BOM header drift, malformed/unclosed quotes, column shifts & mojibake
  5. CSV formula injection (=, +, -, @) payloads
  6. Missing/local/non-direct image URLs & negative/blank/extreme inventory anomalies
`);
}

function parseArgs(argv) {
  const opts = {
    targets: [],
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
    } else if (!arg.startsWith("-")) {
      opts.targets.push(arg);
    } else {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

function expandTargets(targets) {
  const files = [];
  for (const target of targets) {
    const resolved = path.resolve(process.cwd(), target);
    if (!fs.existsSync(resolved)) {
      console.error(`File or directory not found: ${resolved}`);
      process.exit(2);
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const entries = fs
        .readdirSync(resolved)
        .filter((name) => name.toLowerCase().endsWith(".csv"))
        .sort();
      for (const name of entries) {
        files.push({
          displayName: path.join(target, name).replace(/\\/g, "/"),
          resolvedPath: path.join(resolved, name),
        });
      }
    } else {
      files.push({ displayName: target, resolvedPath: resolved });
    }
  }
  return files;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) {
    console.log(pkg.version);
    process.exit(0);
  }
  if (opts.help || opts.targets.length === 0) {
    printHelp();
    process.exit(opts.help ? 0 : 2);
  }

  const files = expandTargets(opts.targets);
  if (files.length === 0) {
    console.error("No .csv files found in target path(s).");
    process.exit(2);
  }

  const reports = files.map(({ displayName, resolvedPath }) => {
    const buf = fs.readFileSync(resolvedPath);
    return runPreflight(buf, {
      filename: displayName,
      platform: opts.platform,
      delimiter: opts.delimiter,
    });
  });

  if (reports.length === 1) {
    const report = reports[0];
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatTerminalReport(report, { color: opts.color }));
    }
    const failed = report.errorCount > 0 || (opts.strict && report.warningCount > 0);
    process.exit(failed ? 1 : 0);
  }

  const totalErrors = reports.reduce((acc, r) => acc + r.errorCount, 0);
  const totalWarnings = reports.reduce((acc, r) => acc + r.warningCount, 0);
  const failedFiles = reports.filter(
    (r) => r.errorCount > 0 || (opts.strict && r.warningCount > 0)
  ).length;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          totalFiles: reports.length,
          failedFiles,
          totalErrors,
          totalWarnings,
          passed: failedFiles === 0,
          files: reports,
        },
        null,
        2
      )
    );
  } else {
    for (const report of reports) {
      console.log(formatTerminalReport(report, { color: opts.color }));
    }
    console.log(
      `Batch Summary: ${reports.length} file(s) scanned, ${failedFiles} failed, ${totalErrors} error(s), ${totalWarnings} warning(s).`
    );
  }

  process.exit(failedFiles > 0 ? 1 : 0);
}

main();
