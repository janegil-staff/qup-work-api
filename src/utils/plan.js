// src/utils/plan.js
// Whether a company may use Qup Work: during the trial, or with a subscription Stripe calls
// active, trialing or past due (Stripe retries the card for a while before giving up).

export function planStatus(company, now = new Date()) {
  const trialLeft = company.trialEndsAt ? Math.ceil((company.trialEndsAt - now) / 86_400_000) : 0;
  const inTrial = company.plan === "trial" && trialLeft > 0;
  return {
    plan: company.plan,
    access: company.plan === "active" || inTrial,
    trialEndsAt: company.trialEndsAt ?? null,
    trialDaysLeft: inTrial ? trialLeft : 0,
    subscription: company.subscription?.subscriptionId
      ? {
          status: company.subscription.status ?? null,
          currentPeriodEnd: company.subscription.currentPeriodEnd ?? null,
          cancelAtPeriodEnd: Boolean(company.subscription.cancelAtPeriodEnd),
        }
      : null,
  };
}

/** Stripe's subscription status → our plan; null leaves the plan as it is. */
export function planFromStripe(status) {
  if (["active", "trialing", "past_due"].includes(status)) return "active";
  if (["canceled", "unpaid", "incomplete_expired", "paused"].includes(status)) return "cancelled";
  return null;
}
