/**
 * B1 document verification. Required documents per claim type, and the exact
 * missing list R3 reports. Pure.
 */

export const REQUIRED_DOCS: Record<string, string[]> = {
  accident: ['RC', 'DRIVING_LICENCE', 'REPAIR_ESTIMATE', 'PHOTOS'],
  theft: ['RC', 'DRIVING_LICENCE', 'FIR', 'BOTH_KEYS'],
  flood: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
  glass: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
}

/** Required documents that were not submitted, sorted (the R3 response list). */
export function missingDocuments(claimType: string, submitted: string[]): string[] {
  const required = REQUIRED_DOCS[claimType] ?? []
  const have = new Set(submitted)
  return required.filter((doc) => !have.has(doc)).sort()
}
