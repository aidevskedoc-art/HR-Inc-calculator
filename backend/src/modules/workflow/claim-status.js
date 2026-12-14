/** Claim status groups, shared by the services and the pure helpers. */

/** Claims that can still change (HR is working on them). */
const OPEN_STATUSES = ['UPLOADED', 'VERIFY', 'CALCULATED'];
/** Claims that can no longer change: with Audit, approved (confirmed) or paid. */
const LOCKED_STATUSES = ['IN_AUDIT', 'APPROVED', 'PAID'];

module.exports = { OPEN_STATUSES, LOCKED_STATUSES };
