/**
 * Deleting an uploaded policy file: the rules, as pure functions (no database), so they are tested.
 *
 * Approved with the user on 10-Dec-2026:
 *  - Admin/HR only, own units only (checked in the route and the service).
 *  - Not allowed once the file's claim is with Audit, approved or paid.
 *  - The claim the file was in: other files left -> back to Verify; no file left -> back to
 *    "waiting for documents" when it came from Darwinbox, otherwise the claim is removed.
 *  - Deleting a file also deletes its duplicate copies. The encrypted file is erased from disk;
 *    the activity log keeps who, when, the file name, employee ID and claim number (never the content).
 */

const { OPEN_STATUSES, LOCKED_STATUSES } = require('./claim-status');

/**
 * What happens to one claim when a policy file in it is deleted.
 *   LOCKED  - refuse the delete (with Audit, approved or paid)
 *   KEEP    - a closed claim (rejected) keeps its record as it is
 *   VERIFY  - other files are left: HR checks and calculates again
 *   WAITING - no file left; it came from Darwinbox (or has a recovery on it): back to "waiting for documents"
 *   REMOVE  - no file left and the app opened the claim only for this file: the claim goes
 */
function claimAfterFileRemoved({ status, darwinboxRef, policiesLeft, hasRecoveries }) {
  if (LOCKED_STATUSES.includes(status)) return 'LOCKED';
  if (!OPEN_STATUSES.includes(status)) return 'KEEP';
  if (policiesLeft > 0) return 'VERIFY';
  if (darwinboxRef || hasRecoveries) return 'WAITING';
  return 'REMOVE';
}

/** Why a file cannot be deleted, in plain words for HR. */
function lockedMessage(claimNo, status) {
  const where = status === 'IN_AUDIT' ? 'with Audit' : status === 'APPROVED' ? 'confirmed' : 'paid';
  return `This file belongs to claim ${claimNo}, which is already ${where}. It cannot be deleted.`;
}

/** One line per claim for the toast and the activity log. */
function claimEffectText({ claimNo, effect }) {
  switch (effect) {
    case 'VERIFY': return `${claimNo} went back to Verify.`;
    case 'WAITING': return `${claimNo} is waiting for documents again.`;
    case 'REMOVE': return `${claimNo} was removed (it had no other file).`;
    default: return '';
  }
}

module.exports = { claimAfterFileRemoved, lockedMessage, claimEffectText };
