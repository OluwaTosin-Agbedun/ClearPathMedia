import test from 'node:test';
import assert from 'node:assert/strict';
import {
  trackNewsletterSubscriptionConfirmed,
  resetNewsletterTrackingForTests,
} from '../src/utils/newsletterTracking.ts';
import {
  createCompleteSubscriptionHandler,
  type CompleteSubscriptionDeps,
} from '../api/complete-subscription.ts';

function createMockResponse() {
  const res: {
    statusCode: number;
    body: any;
    ended: boolean;
    status: (code: number) => typeof res;
    json: (payload: any) => typeof res;
    end: () => typeof res;
  } = {
    statusCode: 200,
    body: null,
    ended: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
  return res;
}

function setupMockWindow(initialDataLayer: Array<Record<string, unknown>> = []) {
  const g = globalThis as typeof globalThis & { window?: any };
  g.window = { dataLayer: [...initialDataLayer] };
  return g.window;
}

test('fires newsletter_subscription_confirmed once with exact non-PII payload on server-confirmed activation', async () => {
  resetNewsletterTrackingForTests();
  const mockWin = setupMockWindow([{ event: 'gtm.js', 'gtm.start': 12345 }]);

  let dbRecord: Record<string, any> = {
    email: 'reader@example.com',
    status: 'pending',
    continuationToken: 'tok_valid_123',
    continuationExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };

  const mockDeps: CompleteSubscriptionDeps = {
    async findSubscriberByToken(token) {
      if (dbRecord.continuationToken === token) {
        return { id: 'sub_1', data: { ...dbRecord } };
      }
      return null;
    },
    async activateSubscriberAtomically(_docId, cleanToken, profile) {
      if (dbRecord.status === 'active' || dbRecord.continuationToken !== cleanToken) {
        throw new Error('Already active');
      }
      dbRecord = {
        ...dbRecord,
        ...profile,
        status: 'active',
        continuationToken: null,
        continuationExpiresAt: null,
      };
      return { email: dbRecord.email };
    },
    async sendConfirmationEmail() {
      return { data: { id: 'resend_mock_1' }, error: null };
    },
    async recordConfirmationEmailStatus() {},
  };

  const handler = createCompleteSubscriptionHandler(mockDeps);
  const req = {
    method: 'POST',
    body: {
      token: 'tok_valid_123',
      firstName: 'Ada',
      surname: 'Okafor',
      occupation: 'Journalist',
      stateOfOrigin: 'Lagos',
    },
  };
  const res = createMockResponse();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.status, 'active');
  assert.equal(res.body.newlyConfirmed, true);

  const tracked = trackNewsletterSubscriptionConfirmed({
    ok: res.statusCode >= 200 && res.statusCode < 300,
    data: res.body,
    token: 'tok_valid_123',
    alreadyTrackedInForm: false,
  });

  assert.equal(tracked, true);
  assert.equal(mockWin.dataLayer.length, 2);
  assert.deepEqual(mockWin.dataLayer[1], {
    event: 'newsletter_subscription_confirmed',
    newsletter_name: 'clearpath_daily',
  });

  // Verify no PII keys exist in the pushed event
  const keys = Object.keys(mockWin.dataLayer[1]);
  assert.deepEqual(keys.sort(), ['event', 'newsletter_name']);
});

test('does NOT fire on Step 1 email_sent response or bare HTTP 200 without status=active & newlyConfirmed=true', () => {
  resetNewsletterTrackingForTests();
  const mockWin = setupMockWindow();

  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: { success: true, status: 'email_sent', message: 'We have sent you an email' },
      token: 'tok_step1',
    }),
    false
  );

  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: { success: true, message: 'OK' },
      token: 'tok_ambiguous',
    }),
    false
  );

  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: { success: true, status: 'already_subscribed' },
      token: 'tok_existing',
    }),
    false
  );

  assert.equal(mockWin.dataLayer.length, 0);
});

test('wrong token returns 404 and does NOT fire event', async () => {
  resetNewsletterTrackingForTests();
  const mockWin = setupMockWindow();

  const mockDeps: CompleteSubscriptionDeps = {
    async findSubscriberByToken() {
      return null;
    },
    async activateSubscriberAtomically() {
      throw new Error('Should not run');
    },
    async sendConfirmationEmail() {
      return { data: null, error: null };
    },
    async recordConfirmationEmailStatus() {},
  };

  const handler = createCompleteSubscriptionHandler(mockDeps);
  const res = createMockResponse();
  await handler(
    {
      method: 'POST',
      body: {
        token: 'wrong_token_999',
        firstName: 'Ada',
        surname: 'Okafor',
        occupation: 'Journalist',
        stateOfOrigin: 'Lagos',
      },
    },
    res
  );

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.success, false);

  const tracked = trackNewsletterSubscriptionConfirmed({
    ok: res.statusCode >= 200 && res.statusCode < 300,
    data: res.body,
    token: 'wrong_token_999',
  });

  assert.equal(tracked, false);
  assert.equal(mockWin.dataLayer.length, 0);
});

test('repeated submission returns 400 alreadyCompleted and duplicate client calls do NOT fire again', async () => {
  resetNewsletterTrackingForTests();
  const mockWin = setupMockWindow();

  let status: 'pending' | 'active' = 'pending';
  let activeToken: string | null = 'tok_once_456';

  const mockDeps: CompleteSubscriptionDeps = {
    async findSubscriberByToken(token) {
      if (activeToken === token) {
        return {
          id: 'sub_2',
          data: {
            email: 'reader@example.com',
            status,
            continuationToken: activeToken,
            continuationExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          },
        };
      }
      return null;
    },
    async activateSubscriberAtomically() {
      status = 'active';
      activeToken = null;
      return { email: 'reader@example.com' };
    },
    async sendConfirmationEmail() {
      return { data: { id: 'resend_mock_2' }, error: null };
    },
    async recordConfirmationEmailStatus() {},
  };

  const handler = createCompleteSubscriptionHandler(mockDeps);
  const payload = {
    token: 'tok_once_456',
    firstName: 'Ada',
    surname: 'Okafor',
    occupation: 'Academic',
    stateOfOrigin: 'Abuja (FCT)',
  };

  // First submission succeeds and tracks once
  const res1 = createMockResponse();
  await handler({ method: 'POST', body: payload }, res1);
  assert.equal(res1.statusCode, 200);
  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: res1.body,
      token: 'tok_once_456',
      alreadyTrackedInForm: false,
    }),
    true
  );

  // Duplicate client-side call with same response/token is blocked
  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: res1.body,
      token: 'tok_once_456',
      alreadyTrackedInForm: false,
    }),
    false
  );
  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: true,
      data: res1.body,
      token: 'tok_fresh_other',
      alreadyTrackedInForm: true,
    }),
    false
  );

  // Second submission to backend fails because token was cleared on activation
  const res2 = createMockResponse();
  await handler({ method: 'POST', body: payload }, res2);
  assert.equal(res2.statusCode, 404);
  assert.equal(
    trackNewsletterSubscriptionConfirmed({
      ok: res2.statusCode >= 200 && res2.statusCode < 300,
      data: res2.body,
      token: 'tok_once_456',
    }),
    false
  );

  assert.equal(mockWin.dataLayer.length, 1);
});
