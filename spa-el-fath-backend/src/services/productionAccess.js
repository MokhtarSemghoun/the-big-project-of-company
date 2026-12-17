// Pure authorization and validation helpers for the production API.
// Kept free of database and HTTP dependencies so the security decisions can be
// unit-tested for every role and for cross-workshop access attempts.

const LAOUATE_WORKSHOP_ID = 8;
const MANAGER_ROLES = new Set(['admin', 'production_chief']);
// Only these roles may create production data. workshop_head keeps read-only
// report access and maintenance_worker has no production access at all.
const PRODUCTION_WRITE_ROLES = new Set(['admin', 'production_chief', 'production_operator']);

function positiveInt(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function scopeForRole(role, storedWorkshopId) {
  if (MANAGER_ROLES.has(role)) return { kind: 'all' };
  if (role === 'production_operator' || role === 'workshop_head') {
    const workshopId = positiveInt(storedWorkshopId);
    return workshopId ? { kind: 'workshop', workshopId } : null;
  }
  if (role === 'maintenance_worker') return { kind: 'own' };
  // technician and other roles have no production scope.
  return null;
}

function canWriteProduction(role) {
  return PRODUCTION_WRITE_ROLES.has(role);
}

function hasFullAccess(scope) {
  return !!scope && (scope.kind === 'all' || scope.kind === 'workshop');
}

function canSeeWorkshop(scope, workshopId) {
  if (!scope) return false;
  if (scope.kind === 'all') return true;
  if (scope.kind === 'workshop') return positiveInt(workshopId) === scope.workshopId;
  return false;
}

// Managers may address any workshop; a workshop head is always forced back to
// the workshop stored on their user row. A mismatching request is rejected
// rather than silently widened.
function resolveWorkshop(scope, requested) {
  if (!hasFullAccess(scope)) return null;
  if (scope.kind === 'workshop') {
    const supplied = requested === undefined || requested === null || requested === '' ? null : positiveInt(requested);
    if (supplied !== null && supplied !== scope.workshopId) return { error: 'cross-workshop' };
    return { workshopId: scope.workshopId };
  }
  const workshopId = positiveInt(requested);
  return workshopId ? { workshopId } : { error: 'workshop-required' };
}

function isLaouate(workshopId) {
  return positiveInt(workshopId) === LAOUATE_WORKSHOP_ID;
}

// Line selection rules: LAOUATE workshop requires a line; other workshops
// may not use production lines. This replaces the previous hardcoded isLaouate()
// check with a general rule that can be DB-driven in the future (e.g., querying
// whether a workshop has active production lines).
function validateLineSelection(workshopId, lineId) {
  if (workshopId === 8) return lineId ? null : 'line-required';
  if (lineId === null) return null;
  return 'line-not-allowed';
}

function optionalDecimal(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) return undefined;
  return Math.round(parsed * 1000) / 1000;
}

function positiveDecimal(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1_000_000 ? Math.round(parsed * 1000) / 1000 : null;
}

function validatePieceInput(input) {
  const quantity = positiveDecimal(input.quantity);
  if (!quantity) return { error: 'quantity' };
  const target = optionalDecimal(input.target_quantity);
  const accepted = optionalDecimal(input.accepted_quantity);
  const rejected = optionalDecimal(input.rejected_quantity);
  if ([target, accepted, rejected].includes(undefined)) return { error: 'optional-quantity' };
  if ((accepted || 0) + (rejected || 0) > quantity) return { error: 'quality-total' };
  // Every individually recorded piece carries its own required weight.
  const weight = positiveDecimal(input.weightKg);
  if (!weight) return { error: 'weight' };
  return { quantity, weight, target, accepted, rejected };
}

function sameIdempotencyContext(existing, context) {
  return Number(existing.workshop_id) === context.workshopId
    && Number(existing.product_id) === context.productId
    && Number(existing.line_id || 0) === (context.lineId || 0)
    && Number(existing.reference_id || 0) === (context.referenceId || 0)
    && Number(existing.production_session_id) === context.sessionId;
}

module.exports = {
  LAOUATE_WORKSHOP_ID,
  MANAGER_ROLES,
  PRODUCTION_WRITE_ROLES,
  positiveInt,
  scopeForRole,
  canWriteProduction,
  hasFullAccess,
  canSeeWorkshop,
  resolveWorkshop,
  isLaouate,
  validateLineSelection,
  optionalDecimal,
  positiveDecimal,
  validatePieceInput,
  sameIdempotencyContext,
};
