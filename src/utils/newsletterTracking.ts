export interface CompleteSubscriptionResponse {
  success?: boolean;
  status?: string;
  newlyConfirmed?: boolean;
  alreadyCompleted?: boolean;
  expired?: boolean;
  error?: string;
  message?: string;
}

export interface TrackConfirmationParams {
  ok: boolean;
  data: CompleteSubscriptionResponse | null | undefined;
  token?: string;
  alreadyTrackedInForm?: boolean;
}

// Session-level deduplication for verified tokens so repeated responses/clicks cannot double-fire
const confirmedTokens = new Set<string>();

export function isNewlyConfirmedSubscription(
  ok: boolean,
  data: CompleteSubscriptionResponse | null | undefined
): boolean {
  return Boolean(
    ok &&
      data &&
      data.success === true &&
      data.status === 'active' &&
      data.newlyConfirmed === true &&
      data.alreadyCompleted !== true
  );
}

export function trackNewsletterSubscriptionConfirmed({
  ok,
  data,
  token,
  alreadyTrackedInForm = false,
}: TrackConfirmationParams): boolean {
  if (alreadyTrackedInForm) return false;
  if (!isNewlyConfirmedSubscription(ok, data)) {
    if (ok && data && data.success === true && typeof console !== 'undefined') {
      console.warn(
        '[newsletterTracking] Skipped newsletter_subscription_confirmed: backend response did not confirm a newly active subscription.',
        {
          hasActiveStatus: data.status === 'active',
          newlyConfirmed: data.newlyConfirmed === true,
          alreadyCompleted: data.alreadyCompleted === true,
        }
      );
    }
    return false;
  }

  const cleanToken = (token || '').trim();
  if (cleanToken && confirmedTokens.has(cleanToken)) {
    return false;
  }

  if (typeof window === 'undefined') return false;

  if (cleanToken) {
    confirmedTokens.add(cleanToken);
  }

  const win = window as typeof window & { dataLayer?: Array<Record<string, unknown>> };
  win.dataLayer = win.dataLayer || [];
  win.dataLayer.push({
    event: 'newsletter_subscription_confirmed',
    newsletter_name: 'clearpath_daily',
  });

  return true;
}

export function resetNewsletterTrackingForTests(): void {
  confirmedTokens.clear();
}
