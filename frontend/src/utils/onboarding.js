// Companies created before the short onboarding launched are never sent to it.
const ONBOARDING_REQUIRED_FROM = new Date('2026-12-12T00:00:00+05:30');

/** True when this company must fill the setup screen before using the app. */
export function needsOnboarding(company) {
  if (!company || company.onboarding_completed) return false;
  const created = company.created_at ? new Date(company.created_at) : null;
  if (!created || Number.isNaN(created.getTime())) return false;
  return created >= ONBOARDING_REQUIRED_FROM;
}
