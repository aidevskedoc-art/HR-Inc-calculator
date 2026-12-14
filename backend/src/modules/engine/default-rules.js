/**
 * Mediclaim Insurance Policy v1.0 (issued 01-Apr-2026, Corporate HR), as data.
 * This is the seed for the rule_sets table. Admin creates later versions in the
 * app; a claim always uses the version in force on its policy start date.
 */
const MEDICLAIM_POLICY_V1 = Object.freeze({
  code: 'MEDICLAIM_V1',
  name: 'Mediclaim Insurance Policy v1.0',
  effectiveFrom: '2026-04-01',
  effectiveTo: null,
  settings: {
    // §3: employer contribution = percent of premium, capped by the slab
    contributionPercent: '50',
    // D1/D2: age decides the slab, taken on the policy start date
    ageAsOf: 'POLICY_START',
    // D5: round once, at the end, to the nearest rupee, half up
    rounding: 'RUPEE_HALF_UP',
    // D6: premium including GST
    premiumBase: 'TOTAL_INCL_GST',
    // D7: multi-year policies pay one year's share per policy year
    multiYear: 'ANNUAL_SHARE',
    // D3: new joiners prorated by month (eligible ÷ 12 × months of cover)
    newJoinerProration: true,
    // D3 month count, as the client's Nov'26 HR sheet counts it (7 of 8 new joiners): months of cover from the
    // joining date to the policy-year end, a part month of 15 days or more counting as a month.
    // 'CALENDAR_MONTH' = the first count (joining month → policy end month). Absent = HALF_MONTH.
    newJoinerMonthCount: 'HALF_MONTH',
    // §4e / R10: moving from company to self policy: eligible only after the company policy ends, prorated
    companyToSelfProration: true,
    // D4: HR-entered custom eligibility replaces the slab cap (never below the policy slab)
    customEligibility: 'REPLACES_CAP_NOT_BELOW_SLAB',
    // §2c / R2: nursing staff are fully covered by the employer for self, spouse and children
    nursingFullCover: true,
    // R9 / D8: exit within N months of policy start → proportionate recovery (working assumption)
    exitRecoveryWithinMonths: 6,
    // §4g: payout months
    payoutMonths: [1, 4, 7, 10],
    // Relations counted as "parents" for the with-parents slab
    parentRelations: ['FATHER', 'MOTHER', 'PARENT', 'PARENTS', 'FATHER-IN-LAW', 'MOTHER-IN-LAW', 'FATHER IN LAW', 'MOTHER IN LAW'],
  },
  // §3 table (same for company-opted and self insurance)
  slabs: [
    { coverage: 'WITHOUT_PARENTS', ageBasis: 'EMPLOYEE', minAge: 0, maxAge: 50, cap: '6000' },
    { coverage: 'WITHOUT_PARENTS', ageBasis: 'EMPLOYEE', minAge: 51, maxAge: null, cap: '9000' },
    { coverage: 'WITH_PARENTS', ageBasis: 'ELDEST_PARENT', minAge: 0, maxAge: 65, cap: '15000' },
    { coverage: 'WITH_PARENTS', ageBasis: 'ELDEST_PARENT', minAge: 66, maxAge: null, cap: '25000' },
  ],
});

module.exports = { MEDICLAIM_POLICY_V1 };
