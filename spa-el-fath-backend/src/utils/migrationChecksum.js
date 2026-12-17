const crypto = require('crypto');

// Normalise line endings before hashing so the same script checked out with
// CRLF (Windows) or LF (Linux) produces one canonical checksum.
function normalizeNewlines(source) {
  return source.replace(/\r\n/g, '\n');
}

function sha256(source) {
  return crypto.createHash('sha256').update(source, 'utf8').digest('hex');
}

function checksum(source) {
  return sha256(normalizeNewlines(source));
}

// Historical records were hashed over the raw bytes present at deploy time.
// Accept any line-ending variant of the same content so legacy records stay
// valid without being rewritten.
function checksumMatches(source, recorded) {
  if (!recorded) return false;
  const lf = normalizeNewlines(source);
  const candidates = new Set([sha256(lf), sha256(source), sha256(lf.replace(/\n/g, '\r\n'))]);
  return candidates.has(recorded);
}

module.exports = { normalizeNewlines, sha256, checksum, checksumMatches };
