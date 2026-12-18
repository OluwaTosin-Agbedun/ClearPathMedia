import { db, collection, query, where, getDocs, updateDoc, doc, limit, runTransaction } from './_db.js';
import { sendConfirmationEmail } from './_email.js';

class SubscriptionHttpError extends Error {
  httpStatus: number;
  payload: Record<string, any>;

  constructor(httpStatus: number, payload: Record<string, any>) {
    super(payload.error || 'Subscription completion failed.');
    this.httpStatus = httpStatus;
    this.payload = payload;
  }
}

export interface CompleteSubscriptionDeps {
  findSubscriberByToken: (token: string) => Promise<{ id: string; data: Record<string, any> } | null>;
  activateSubscriberAtomically: (
    docId: string,
    cleanToken: string,
    profile: {
      firstName: string;
      lastName: string;
      fullName: string;
      occupation: string;
      stateOfOrigin: string;
      nowIso: string;
    }
  ) => Promise<{ email: string }>;
  sendConfirmationEmail: (email: string, fullName: string) => Promise<any>;
  recordConfirmationEmailStatus: (docId: string, payload: Record<string, any>) => Promise<void>;
}

const defaultDeps: CompleteSubscriptionDeps = {
  async findSubscriberByToken(cleanToken: string) {
    const colRef = collection(db, 'newsletterSubscribers');
    const q = query(colRef, where('continuationToken', '==', cleanToken), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return { id: snap.docs[0].id, data: snap.docs[0].data() as Record<string, any> };
  },

  async activateSubscriberAtomically(docId, cleanToken, profile) {
    const docRef = doc(db, 'newsletterSubscribers', docId);
    return await runTransaction(db, async (tx) => {
      const freshSnap = await tx.get(docRef);
      if (!freshSnap.exists()) {
        throw new SubscriptionHttpError(404, {
          success: false,
          error: 'Invalid or expired continuation link.',
        });
      }

      const freshData = freshSnap.data() as Record<string, any>;

      if (freshData.status === 'active') {
        throw new SubscriptionHttpError(400, {
          success: false,
          error: 'This subscription has already been completed.',
          alreadyCompleted: true,
        });
      }

      if (freshData.continuationToken !== cleanToken) {
        throw new SubscriptionHttpError(404, {
          success: false,
          error: 'Invalid or expired continuation link.',
        });
      }

      if (freshData.continuationExpiresAt) {
        const expiresTime = new Date(freshData.continuationExpiresAt).getTime();
        if (isNaN(expiresTime) || expiresTime < Date.now()) {
          throw new SubscriptionHttpError(400, {
            success: false,
            error: 'This continuation link has expired (24-hour limit). Please start subscription again.',
            expired: true,
          });
        }
      }

      tx.update(docRef, {
        firstName: profile.firstName,
        lastName: profile.lastName,
        fullName: profile.fullName,
        occupation: profile.occupation || 'Not Specified',
        stateOfOrigin: profile.stateOfOrigin || 'Not Specified',
        status: 'active',
        continuationToken: null,
        continuationExpiresAt: null,
        completedAt: profile.nowIso,
        updatedAt: profile.nowIso,
      });

      return { email: freshData.email };
    });
  },

  sendConfirmationEmail,

  async recordConfirmationEmailStatus(docId: string, payload: Record<string, any>) {
    await updateDoc(doc(db, 'newsletterSubscribers', docId), payload);
  },
};

export function createCompleteSubscriptionHandler(deps: CompleteSubscriptionDeps = defaultDeps) {
  return async function handler(req: any, res: any) {
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    const { token, firstName, surname, lastName, occupation, stateOfOrigin } = req.body || {};
    const cleanToken = (token || '').toString().trim();
    const fName = (firstName || '').toString().trim();
    const sName = (surname || lastName || '').toString().trim();
    const occ = (occupation || '').toString().trim();
    const state = (stateOfOrigin || '').toString().trim();

    if (!cleanToken) {
      return res.status(400).json({ success: false, error: 'Continuation token is required.' });
    }

    if (!fName || !sName) {
      return res.status(400).json({ success: false, error: 'First name and surname are required.' });
    }

    if (!occ || occ === 'Not Specified') {
      return res.status(400).json({ success: false, error: 'Occupation is required.' });
    }

    if (!state || state === 'Not Specified') {
      return res.status(400).json({ success: false, error: 'State of residence is required.' });
    }

    try {
      const found = await deps.findSubscriberByToken(cleanToken);
      if (!found) {
        return res.status(404).json({
          success: false,
          error: 'Invalid or expired continuation link.',
        });
      }

      const { id: docId, data: docData } = found;

      if (docData.status === 'active') {
        return res.status(400).json({
          success: false,
          error: 'This subscription has already been completed.',
          alreadyCompleted: true,
        });
      }

      if (docData.continuationExpiresAt) {
        const expiresTime = new Date(docData.continuationExpiresAt).getTime();
        if (isNaN(expiresTime) || expiresTime < Date.now()) {
          return res.status(400).json({
            success: false,
            error: 'This continuation link has expired (24-hour limit). Please start subscription again.',
            expired: true,
          });
        }
      }

      const fullName = `${fName} ${sName}`.trim() || 'Subscriber';
      const nowIso = new Date().toISOString();

      // Atomically activate subscriber record & clear continuationToken once
      const activated = await deps.activateSubscriberAtomically(docId, cleanToken, {
        firstName: fName,
        lastName: sName,
        fullName,
        occupation: occ || 'Not Specified',
        stateOfOrigin: state || 'Not Specified',
        nowIso,
      });

      const subscriberEmail = activated.email || docData.email;

      // Send final confirmation email via Resend (preserving existing behavior & copy)
      let confirmationResendId: string | null = null;
      try {
        const emailRes = await deps.sendConfirmationEmail(subscriberEmail, fullName);
        confirmationResendId = emailRes.data?.id || null;

        await deps.recordConfirmationEmailStatus(docId, {
          confirmationEmailSentAt: new Date().toISOString(),
          confirmationResendId,
          confirmationDeliveryStatus: 'sent',
        });
      } catch (emailErr: any) {
        console.error('Error sending confirmation email via Resend:', emailErr);
        await deps.recordConfirmationEmailStatus(docId, {
          confirmationDeliveryStatus: 'failed',
          confirmationDeliveryError: emailErr.message || 'Resend API error',
        });
      }

      return res.status(200).json({
        success: true,
        status: 'active',
        newlyConfirmed: true,
        message: 'Your subscription has been completed successfully. A confirmation email has been sent to you.',
        email: subscriberEmail,
        fullName,
      });
    } catch (err: any) {
      if (err instanceof SubscriptionHttpError) {
        return res.status(err.httpStatus).json(err.payload);
      }
      console.error('Complete subscription endpoint error:', err);
      return res.status(500).json({
        success: false,
        error: err.message || 'Internal server error completing subscription.',
      });
    }
  };
}

export default createCompleteSubscriptionHandler();
