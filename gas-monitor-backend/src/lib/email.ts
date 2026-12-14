import { Resend } from 'resend';

export const EMAIL_FROM = process.env.EMAIL_FROM ?? '4FG Smart Gas Monitor <onboarding@resend.dev>';

let client: Resend | null = null;
export function getClient(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!client) client = new Resend(process.env.RESEND_API_KEY);
  return client;
}

type OtpEmailPurpose = 'SIGNUP_VERIFICATION' | 'PASSWORD_RESET';

const COPY: Record<OtpEmailPurpose, { subject: string; heading: string; body: string }> = {
  SIGNUP_VERIFICATION: {
    subject: 'Verify your email — 4FG Smart Gas Monitor',
    heading: 'Verify your email address',
    body: 'Use this code to finish creating your 4FG Smart Gas Monitor account.'
  },
  PASSWORD_RESET: {
    subject: 'Reset your password — 4FG Smart Gas Monitor',
    heading: 'Reset your password',
    body: 'Use this code to reset your 4FG Smart Gas Monitor password.'
  }
};

/** Returns whether the email was handed to Resend (false = not configured or refused). */
export async function sendOtpEmail(to: string, code: string, purpose: OtpEmailPurpose): Promise<boolean> {
  const { subject, heading, body } = COPY[purpose];
  const resend = getClient();

  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — ${purpose} OTP for ${to}: ${code}`);
    return false;
  }

  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to,
    subject,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">${heading}</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">${body}</p>
        <div style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #12271d; background: #e9f6ec; border-radius: 8px; padding: 16px 20px; text-align: center; margin: 0 0 24px;">${code}</div>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
      </div>
    `
  });

  if (error) {
    console.error(`[email] Resend failed to send ${purpose} OTP to ${to}:`, error);
    return false;
  }
  return true;
}

/**
 * Email a staff invite (vendor staff roles) with its one-time link. Returns whether it
 * was handed to Resend, so the owner can be told when the invite was saved but the
 * email did not go out. Outside production the link is logged when email is not
 * configured (like OTPs); in production it never is.
 */
export async function sendStaffInviteEmail(input: {
  to: string;
  businessName: string;
  /** The role they are given, e.g. "Store keeper". */
  roleName: string;
  /** "All branches" or the branch names (lib/staff.ts scopeLabel). */
  scope: string;
  link: string;
  expiresAt: Date;
}): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    const detail = process.env.NODE_ENV !== 'production' ? `: ${input.link}` : '';
    console.warn(`[email] RESEND_API_KEY not set — staff invite for ${input.to} not sent${detail}`);
    return false;
  }

  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: `${input.businessName} invited you to join their team`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">You have been invited to join a business</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 12px;">
          <strong>${escapeHtml(input.businessName)}</strong> invited you to work with them on 4FG Smart Gas Monitor.
        </p>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">
          Role: <strong>${escapeHtml(input.roleName)}</strong><br />
          Branches: <strong>${escapeHtml(input.scope)}</strong>
        </p>
        <p style="margin: 0 0 24px;">
          <a href="${escapeHtml(input.link)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Accept the invitation</a>
        </p>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">This link works once and expires on ${input.expiresAt.toUTCString()}. If you were not expecting this, you can ignore this email.</p>
      </div>
    `
  });

  if (error) {
    console.error(`[email] Resend failed to send a staff invite to ${input.to}:`, error);
    return false;
  }
  return true;
}

/**
 * Email a rider their logistics-company invite. There is no token: the invite is
 * claimed when a rider account with this verified email has a rider profile
 * (`claimFleetInvite`), so the email only tells them how to get there.
 * Returns whether it was handed to Resend.
 */
export async function sendFleetInviteEmail(input: {
  to: string;
  companyName: string;
  expiresAt: Date;
}): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — fleet invite for ${input.to} not sent`);
    return false;
  }

  const base = (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');
  const signUp = `${base}/sign-up?role=rider`;
  const signIn = `${base}/sign-in`;
  const company = escapeHtml(input.companyName);

  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: `${input.companyName} invited you to ride with them on 4FG`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">You've been invited to join a rider fleet</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 16px;">
          <strong>${company}</strong> invited you to deliver gas orders as one of their riders on 4FG Smart Gas Monitor.
        </p>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">
          Sign up as a <strong>Rider</strong> with this email address (${escapeHtml(input.to)}) in the 4FG app or on the website,
          verify your email and fill in your rider details. You join the fleet automatically.
          Already a 4FG rider with this email? Just sign in.
        </p>
        <p style="margin: 0 0 16px;">
          <a href="${escapeHtml(signUp)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Sign up as a rider</a>
        </p>
        <p style="font-size: 14px; margin: 0 0 24px;"><a href="${escapeHtml(signIn)}" style="color: #2d7450;">I already have an account</a></p>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">This invite expires on ${input.expiresAt.toUTCString()}. If you weren't expecting this, you can safely ignore this email.</p>
      </div>
    `
  });

  if (error) {
    console.error(`[email] Resend failed to send a fleet invite to ${input.to}:`, error);
    return false;
  }
  return true;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Email an admin's reply to the person who raised a ticket. Returns whether it
 * was actually handed to Resend, so the inbox can tell the agent when a reply
 * was saved but not delivered.
 */
export async function sendTicketReplyEmail(input: {
  to: string;
  name: string;
  ticketNumber: number;
  subject: string;
  body: string;
}): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — ticket #${input.ticketNumber} reply to ${input.to} not sent`);
    return false;
  }

  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    replyTo: process.env.SUPPORT_EMAIL ?? undefined,
    subject: `Re: ${input.subject} [#${input.ticketNumber}]`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor Support</p>
        <p style="font-size: 15px; color: #1a2e1a; margin: 0 0 16px;">Hi ${escapeHtml(input.name)},</p>
        <p style="font-size: 15px; color: #333; line-height: 1.6; white-space: pre-wrap; margin: 0 0 24px;">${escapeHtml(input.body)}</p>
        <p style="font-size: 12px; color: #888; line-height: 1.5;">Ticket #${input.ticketNumber} — ${escapeHtml(input.subject)}. Reply to this email to continue the conversation.</p>
      </div>
    `
  });

  if (error) {
    console.error(`[email] Resend failed to send ticket #${input.ticketNumber} reply:`, error);
    return false;
  }
  return true;
}

/**
 * The customer's delivery PIN, sent once their order is paid. Guests have no
 * account to see it in, so this email is how they get it. The PIN is never
 * logged, not even when email is not configured.
 */
export async function sendDeliveryPinEmail(input: {
  to: string;
  name: string;
  pin: string;
  orderRef: string;
  item: string;
}): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — delivery PIN for order ${input.orderRef} not emailed`);
    return false;
  }
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: `Order ${input.orderRef} is paid — your delivery PIN`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <p style="font-size: 15px; color: #1a2e1a; margin: 0 0 12px;">Hi ${escapeHtml(input.name)},</p>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 8px;">We've received payment for order <strong>${escapeHtml(input.orderRef)}</strong> (${escapeHtml(input.item)}).</p>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">When your gas arrives, give the rider this PIN. They can't complete the delivery without it, so only share it once you have your gas.</p>
        <div style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #12271d; background: #e9f6ec; border-radius: 8px; padding: 16px 20px; text-align: center; margin: 0 0 24px;">${escapeHtml(input.pin)}</div>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">Nobody from 4FG will ever ask you for this PIN by phone.</p>
      </div>
    `
  });
  if (error) {
    console.error(`[email] Resend failed to send the delivery PIN for order ${input.orderRef}:`, error);
    return false;
  }
  return true;
}

const webBase = () => (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');
export const testerPortalUrl = () => `${webBase()}/testers`;

/** The sign-in code for the beta-tester bug tracker. */
export async function sendTesterCodeEmail(to: string, code: string): Promise<void> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — tester sign-in code for ${to}: ${code}`);
    return;
  }
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to,
    subject: 'Your sign-in code — 4FG beta testing',
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG beta testing</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Sign in to the bug tracker</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">Use this code to sign in and report bugs.</p>
        <div style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #12271d; background: #e9f6ec; border-radius: 8px; padding: 16px 20px; text-align: center; margin: 0 0 24px;">${code}</div>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">This code expires in 10 minutes. If you didn't request it, ignore this email.</p>
      </div>
    `
  });
  if (error) console.error(`[email] Resend failed to send a tester code to ${to}:`, error);
}

/** Tell someone they have been added as a beta tester. Returns whether it was handed to Resend. */
export async function sendTesterInviteEmail(input: { to: string; name: string }): Promise<boolean> {
  const link = testerPortalUrl();
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — tester invite for ${input.to} not sent`);
    return false;
  }
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: "You're invited to test the 4FG app",
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG beta testing</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Hi ${escapeHtml(input.name)}, welcome to the test team</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">
          Use the bug tracker to report anything that goes wrong while testing the 4FG app. Sign in with this email
          address: we send you a one-time code each time, so there is no password to remember.
        </p>
        <p style="margin: 0 0 24px;">
          <a href="${escapeHtml(link)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Open the bug tracker</a>
        </p>
        <p style="font-size: 13px; color: #888; line-height: 1.5;">If you weren't expecting this, you can safely ignore this email.</p>
      </div>
    `
  });
  if (error) {
    console.error(`[email] Resend failed to send a tester invite to ${input.to}:`, error);
    return false;
  }
  return true;
}

/** A report changed in a way the tester should act on (needs info, or fixed and ready to retest). */
export async function sendTesterBugUpdateEmail(input: {
  to: string;
  name: string;
  number: number;
  title: string;
  heading: string;
  message: string;
}): Promise<void> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — update on bug #${input.number} to ${input.to} not sent`);
    return;
  }
  const link = `${testerPortalUrl()}/reports/${input.number}`;
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: `Bug #${input.number}: ${input.heading}`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG beta testing</p>
        <p style="font-size: 15px; color: #1a2e1a; margin: 0 0 12px;">Hi ${escapeHtml(input.name)},</p>
        <p style="font-size: 15px; color: #333; line-height: 1.6; margin: 0 0 8px;"><strong>#${input.number} · ${escapeHtml(input.title)}</strong></p>
        <p style="font-size: 15px; color: #333; line-height: 1.6; white-space: pre-wrap; margin: 0 0 24px;">${escapeHtml(input.message)}</p>
        <p style="margin: 0;"><a href="${escapeHtml(link)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Open the report</a></p>
      </div>
    `
  });
  if (error) console.error(`[email] Resend failed to send bug #${input.number} update:`, error);
}

/**
 * A paid order is waiting for the vendor to accept it (lib/vendorEscalation.ts, the
 * urgent step). Goes to the vendor owner. Returns whether Resend took it.
 */
export async function sendVendorOrderWaitingEmail(input: {
  to: string;
  businessName: string;
  orderRef: string;
  minutesWaiting: number;
  cancelInMinutes: number | null;
}): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — order waiting alert for ${input.to} not sent`);
    return false;
  }
  const link = `${webBase()}/dashboard`;
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: `Urgent: order ${input.orderRef} is waiting for you to accept it`,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">A customer has paid and is waiting</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">
          Order <strong>${escapeHtml(input.orderRef)}</strong> for ${escapeHtml(input.businessName)} was paid ${input.minutesWaiting} minutes ago
          and has not been accepted yet. Accept it so a rider can collect it, or reject it if you cannot fill it.
          ${input.cancelInMinutes ? `If nobody accepts it within ${input.cancelInMinutes} more minutes, it will be cancelled and the customer refunded.` : ''}
        </p>
        <p style="margin: 0 0 24px;">
          <a href="${escapeHtml(link)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Open your orders</a>
        </p>
      </div>
    `
  });
  if (error) {
    console.error(`[email] Resend failed to send an order waiting alert to ${input.to}:`, error);
    return false;
  }
  return true;
}

/**
 * Subscription billing notice to a business owner (lib/subscriptions.ts): trial ending,
 * renewal coming, payment failed, subscription ended. Returns whether Resend took it.
 */
export async function sendBillingEmail(input: { to: string; subject: string; heading: string; body: string }): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — billing email "${input.subject}" for ${input.to} not sent`);
    return false;
  }
  const link = `${webBase()}/dashboard/billing`;
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: input.to,
    subject: input.subject,
    html: `
      <div style="font-family: -apple-system, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px;">
        <p style="font-size: 13px; font-weight: 700; letter-spacing: 0.5px; color: #2d7450; text-transform: uppercase; margin: 0 0 24px;">4FG Smart Gas Monitor</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">${escapeHtml(input.heading)}</h1>
        <p style="font-size: 15px; color: #444; line-height: 1.5; margin: 0 0 24px;">${escapeHtml(input.body)}</p>
        <p style="margin: 0;"><a href="${escapeHtml(link)}" style="display: inline-block; background: #2d7450; color: #fff; text-decoration: none; font-weight: 700; padding: 12px 22px; border-radius: 8px;">Open billing</a></p>
      </div>
    `
  });
  if (error) {
    console.error(`[email] Resend failed to send billing email to ${input.to}:`, error);
    return false;
  }
  return true;
}
