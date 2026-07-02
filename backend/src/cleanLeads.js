/**
 * cleanLeads.js
 * Cleans and normalizes a JSON array of marketing leads.
 * Handles misaligned columns, normalizes timestamps, adds computed fields
 * and validation flags. Safe to run standalone or import as a module.
 *
 * Usage (standalone):
 *   node cleanLeads.js input.json output.json
 *
 * Usage (as module):
 *   import { cleanLeads } from './cleanLeads.js';
 *   const { data, report } = cleanLeads(rawRows);
 */

// ─── constants ───────────────────────────────────────────────────────────────

const VALID_TYPES   = new Set(['HOT', 'NORMAL']);
const VALID_SOURCES = new Set(['website', 'facebook', 'instagram', 'linkedin',
                               'twitter', 'referral', 'email', 'organic',
                               'google', 'other']);

// ISO-8601 / RFC-3339 timestamp (with or without trailing Z / offset)
const RE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

// "Long sentence" heuristic: more than 4 words or contains spaces and is > 20 chars
const RE_LONG_TEXT = /\s{2,}|\w+\s+\w+\s+\w+\s+\w+/;

// ─── helpers ─────────────────────────────────────────────────────────────────

function isTimestamp(value) {
  return typeof value === 'string' && RE_TIMESTAMP.test(value.trim());
}

function isLongText(value) {
  return typeof value === 'string' && value.trim().length > 25 && RE_LONG_TEXT.test(value);
}

function isValidType(value) {
  return typeof value === 'string' && VALID_TYPES.has(value.trim().toUpperCase());
}

function isValidSource(value) {
  return typeof value === 'string' && VALID_SOURCES.has(value.trim().toLowerCase());
}

function toISO(value) {
  if (!value) return null;
  try {
    const d = new Date(value);
    if (isNaN(d.getTime())) return null;
    return d.toISOString(); // always UTC, ending in Z
  } catch {
    return null;
  }
}

/**
 * Attempt to recover a misaligned row.
 * Strategy: walk all fields and re-assign values based on content patterns.
 */
function repairRow(raw, rowIndex, log) {
  const fixes = [];

  // Work with a mutable copy
  let {
    id, name, email, phone, company,
    message, source, created_at, type,
    status, response_at, converted,
    ...extra
  } = raw;

  // ── Detect shift: "type" contains a timestamp ─────────────────────────────
  if (isTimestamp(type) && !isTimestamp(created_at)) {
    fixes.push(`  [row ${rowIndex}] "type" contained timestamp → moved to "created_at". Old type value: "${type}"`);
    created_at = type;
    type       = undefined;
  }

  // ── Detect shift: "source" contains long text (likely message) ────────────
  if (isLongText(source) && (!message || message === '')) {
    fixes.push(`  [row ${rowIndex}] "source" contained long text → moved to "message". Old source value: "${source?.substring(0, 60)}…"`);
    message = source;
    source  = undefined;
  }

  // ── Detect shift: "created_at" contains a type keyword ───────────────────
  if (isValidType(String(created_at || '')) && !isValidType(String(type || ''))) {
    fixes.push(`  [row ${rowIndex}] "created_at" contained a type keyword → moved to "type". Old created_at value: "${created_at}"`);
    type       = String(created_at).toUpperCase();
    created_at = undefined;
  }

  // ── Detect shift: "status" contains a source keyword ─────────────────────
  if (isValidSource(String(status || '')) && !isValidSource(String(source || ''))) {
    fixes.push(`  [row ${rowIndex}] "status" contained a source keyword → moved to "source". Old status: "${status}"`);
    source = String(status).toLowerCase();
    status = undefined;
  }

  // ── Normalise type ────────────────────────────────────────────────────────
  const typeNorm = typeof type === 'string' ? type.trim().toUpperCase() : null;
  type = VALID_TYPES.has(typeNorm) ? typeNorm : 'NORMAL';

  // ── Normalise source ─────────────────────────────────────────────────────
  const srcNorm = typeof source === 'string' ? source.trim().toLowerCase() : null;
  source = VALID_SOURCES.has(srcNorm) ? srcNorm : (srcNorm || 'unknown');

  // ── Normalise timestamps ──────────────────────────────────────────────────
  const createdISO  = toISO(created_at);
  const responseISO = toISO(response_at);

  if (createdISO  !== (created_at  ? new Date(created_at).toISOString()  : null)) fixes.push(`  [row ${rowIndex}] Normalised created_at`);
  if (responseISO !== (response_at ? new Date(response_at).toISOString() : null)) fixes.push(`  [row ${rowIndex}] Normalised response_at`);

  // ── Computed field ────────────────────────────────────────────────────────
  let response_time_seconds = null;
  if (createdISO && responseISO) {
    response_time_seconds = Math.round(
      (new Date(responseISO) - new Date(createdISO)) / 1000
    );
  }

  // ── Validation flags ──────────────────────────────────────────────────────
  const is_valid_type      = VALID_TYPES.has(type);
  const is_valid_source    = VALID_SOURCES.has(source);
  const is_valid_timestamp = Boolean(createdISO);

  const cleaned = {
    id,
    name,
    email,
    phone:                phone  ?? null,
    company:              company ?? null,
    message:              message ?? null,
    source,
    created_at:           createdISO,
    type,
    status:               status ?? null,
    response_at:          responseISO,
    converted:            converted === 'TRUE' || converted === true || converted === 1,
    // ── computed ──
    response_time_seconds,
    // ── validation flags ──
    is_valid_type,
    is_valid_source,
    is_valid_timestamp,
    // ── preserve any unknown extra columns ──
    ...extra,
  };

  if (fixes.length > 0) {
    log.push(...fixes);
  }

  return { cleaned, fixed: fixes.length > 0 };
}

// ─── main export ─────────────────────────────────────────────────────────────

/**
 * @param {object[]} rows  - Raw lead objects (parsed from JSON / TSV / CSV)
 * @returns {{ data: object[], report: object }}
 */
export function cleanLeads(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Input must be an array of objects.');

  const fixLog   = [];
  const cleaned  = [];
  let fixedCount = 0;
  let errorCount = 0;

  for (let i = 0; i < rows.length; i++) {
    try {
      const { cleaned: row, fixed } = repairRow(rows[i], i + 1, fixLog);
      cleaned.push(row);
      if (fixed) fixedCount++;
    } catch (err) {
      errorCount++;
      fixLog.push(`  [row ${i + 1}] SKIPPED due to error: ${err.message}`);
      // Still include the original row, un-cleaned, so no data is lost
      cleaned.push({ ...rows[i], _clean_error: err.message });
    }
  }

  const invalidTypeCount      = cleaned.filter(r => !r.is_valid_type).length;
  const invalidSourceCount    = cleaned.filter(r => !r.is_valid_source).length;
  const invalidTimestampCount = cleaned.filter(r => !r.is_valid_timestamp).length;

  const report = {
    total:                rows.length,
    fixed:                fixedCount,
    errors:               errorCount,
    invalidTypes:         invalidTypeCount,
    invalidSources:       invalidSourceCount,
    invalidTimestamps:    invalidTimestampCount,
    fixLog,
  };

  return { data: cleaned, report };
}

// ─── standalone CLI ───────────────────────────────────────────────────────────

if (process.argv[1] && process.argv[1].endsWith('cleanLeads.js')) {
  import('fs').then(({ readFileSync, writeFileSync }) => {
    const [,, inputPath, outputPath] = process.argv;

    if (!inputPath) {
      console.error('Usage: node cleanLeads.js <input.json> [output.json]');
      process.exit(1);
    }

    let raw;
    try {
      raw = JSON.parse(readFileSync(inputPath, 'utf8'));
    } catch (err) {
      console.error(`Failed to read/parse input file: ${err.message}`);
      process.exit(1);
    }

    const { data, report } = cleanLeads(raw);

    // Print report
    console.log('\n── Clean Report ─────────────────────────────────');
    console.log(`  Total rows        : ${report.total}`);
    console.log(`  Rows fixed        : ${report.fixed}`);
    console.log(`  Errors            : ${report.errors}`);
    console.log(`  Invalid types     : ${report.invalidTypes}`);
    console.log(`  Invalid sources   : ${report.invalidSources}`);
    console.log(`  Invalid timestamps: ${report.invalidTimestamps}`);

    if (report.fixLog.length > 0) {
      console.log('\n── Fix Log ──────────────────────────────────────');
      report.fixLog.forEach(l => console.log(l));
    }
    console.log('─────────────────────────────────────────────────\n');

    const dest = outputPath || inputPath.replace(/\.json$/, '_cleaned.json');
    writeFileSync(dest, JSON.stringify(data, null, 2), 'utf8');
    console.log(`Cleaned data written to: ${dest}`);
  });
}
