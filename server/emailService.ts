import nodemailer from 'nodemailer';

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHeaderNewlines(raw: string): string {
  return String(raw || '').replace(/[\r\n]+/g, ' ').trim();
}

export function isSmtpConfigured(): boolean {
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();
  return user.length > 0 && pass.length > 0;
}

function getTransporter() {
  const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass }
  });
}

export interface SuperAdminGovernanceEmailPayload {
  toEmail: string;
  toName: string;
  requestId: string;
  actionType: 'revoke' | 'suspend' | 'unrevoke' | 'revoke_sessions';
  requestOrigin: 'self_service' | 'super_admin';
  targetDisplayName: string;
  targetEmail: string;
  targetRole: string;
  reason: string;
  requestedByEmail: string;
  requestedByDisplayName?: string;
  requiredApprovals: number;
  approveUrl: string;
  rejectUrl: string;
}

function buildGovernanceEmailContent(payload: SuperAdminGovernanceEmailPayload) {
  const actionHeadline =
    payload.actionType === 'unrevoke'
      ? 'UNREVOKE ROLE APPROVAL REQUIRED'
      : payload.actionType === 'revoke'
      ? 'ROLE REVOCATION APPROVAL REQUIRED'
      : payload.actionType === 'suspend'
      ? 'ROLE SUSPENSION APPROVAL REQUIRED'
      : 'SESSION RESET APPROVAL REQUIRED';

  const originLabel =
    payload.requestOrigin === 'self_service'
      ? `Self-Service Role Request (${payload.requestedByEmail})`
      : `Super Admin Proposal (${payload.requestedByEmail})`;

  const subject = stripHeaderNewlines(
    `[Scrap Pay] ${actionHeadline} — ${payload.targetEmail} (${payload.requiredApprovals} Super Admins Required)`
  );

  const textBody = [
    `Scrap Pay Governance Security Notice`,
    ``,
    `Action: ${actionHeadline}`,
    `Requested / Sent By: ${payload.requestedByDisplayName || payload.requestedByEmail} (${payload.requestedByEmail})`,
    `Target Account: ${payload.targetDisplayName} (${payload.targetEmail})`,
    `Role: ${payload.targetRole}`,
    `Reason: ${payload.reason}`,
    `Quorum Required: ${payload.requiredApprovals} independent Super Admin approval(s)`,
    `Security Policy: Link expires in 2 hours, is single-use, and requires signed-in Super Admin confirmation + step-up re-authentication (opening the link never auto-approves).`,
    ``,
    `Sign in as ${payload.toEmail} and review/approve this request:`,
    payload.approveUrl,
    ``,
    `Review/Reject this request:`,
    payload.rejectUrl,
    ``,
    `Request ID: ${payload.requestId}`
  ].join('\n');

  const safeApproveUrl = escapeHtml(payload.approveUrl);
  const safeRejectUrl = escapeHtml(payload.rejectUrl);
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background: #ffffff; color: #0f172a;">
      <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #047857; margin-bottom: 6px;">
        Scrap Pay Multi-Admin Governance
      </div>
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 800; color: #0f172a;">
        ${escapeHtml(actionHeadline)}
      </h2>
      <p style="font-size: 13px; color: #475569; line-height: 1.5; margin: 0 0 16px 0;">
        Hello ${escapeHtml(payload.toName || payload.toEmail)}, your independent Super Admin review (${payload.requiredApprovals} required peer approvals) is requested before this role status changes.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; font-size: 12px; line-height: 1.7; margin-bottom: 18px;">
        <div><strong>Target Administrator:</strong> ${escapeHtml(payload.targetDisplayName)} (${escapeHtml(payload.targetEmail)})</div>
        <div><strong>Role:</strong> ${escapeHtml(payload.targetRole)}</div>
        <div><strong>Request Origin:</strong> ${escapeHtml(originLabel)}</div>
        <div><strong>Reason:</strong> ${escapeHtml(payload.reason)}</div>
        <div><strong>Request ID:</strong> <code>${escapeHtml(payload.requestId)}</code></div>
      </div>
      <div style="margin-bottom: 18px;">
        <a href="${safeApproveUrl}" style="display: inline-block; padding: 11px 20px; border-radius: 10px; background: #059669; color: #ffffff; font-weight: 700; font-size: 13px; text-decoration: none; margin-right: 10px;">
          Review &amp; Approve
        </a>
        <a href="${safeRejectUrl}" style="display: inline-block; padding: 11px 18px; border-radius: 10px; background: #fee2e2; color: #991b1b; font-weight: 700; font-size: 13px; text-decoration: none;">
          Review &amp; Reject
        </a>
      </div>
      <p style="font-size: 11px; color: #64748b; margin: 0;">
        Security notice: Opening this email never auto-approves. Action requires signing into <strong>${escapeHtml(payload.toEmail)}</strong>, MFA (when enrolled), recent step-up re-authentication, and explicit confirmation. Single-use link expires in 2 hours.
      </p>
    </div>
  `;

  return { subject, textBody, htmlBody };
}

function encodeBase64UrlUtf8(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Sends the approval email directly from the requester's own Gmail address via Google Gmail API.
 */
export async function sendViaRequesterGmailApi(params: {
  gmailAccessToken: string;
  fromEmail: string;
  fromName?: string;
  payload: SuperAdminGovernanceEmailPayload;
}): Promise<{
  status: 'sent' | 'failed';
  senderEmail: string;
  transport: 'requester_gmail_oauth';
  sentAt?: string;
  error?: string;
}> {
  const safeFromEmail = stripHeaderNewlines(params.fromEmail);
  const safeFromName = stripHeaderNewlines(params.fromName || params.fromEmail).replace(/["\\]/g, '');
  const safeToEmail = stripHeaderNewlines(params.payload.toEmail);
  const { subject, textBody, htmlBody } = buildGovernanceEmailContent(params.payload);

  const boundary = `sp_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;

  const rawMime = [
    `From: "${safeFromName}" <${safeFromEmail}>`,
    `To: ${safeToEmail}`,
    `Reply-To: ${safeFromEmail}`,
    `Subject: ${encodedSubject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    textBody,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    htmlBody,
    ``,
    `--${boundary}--`
  ].join('\r\n');

  try {
    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.gmailAccessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ raw: encodeBase64UrlUtf8(rawMime) })
    });
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => null);
      const errDetail = errJson?.error?.message || `Gmail API returned HTTP ${resp.status}`;
      return {
        status: 'failed',
        senderEmail: safeFromEmail,
        transport: 'requester_gmail_oauth',
        error: String(errDetail).slice(0, 220)
      };
    }
    return {
      status: 'sent',
      senderEmail: safeFromEmail,
      transport: 'requester_gmail_oauth',
      sentAt: new Date().toISOString()
    };
  } catch (err: any) {
    return {
      status: 'failed',
      senderEmail: safeFromEmail,
      transport: 'requester_gmail_oauth',
      error: String(err?.message || 'Gmail API send failed').slice(0, 220)
    };
  }
}

export async function sendSuperAdminApprovalEmail(
  payload: SuperAdminGovernanceEmailPayload
): Promise<{
  status: 'sent' | 'smtp_not_configured' | 'failed';
  senderEmail?: string;
  transport: 'smtp_relay';
  sentAt?: string;
  error?: string;
}> {
  if (!isSmtpConfigured()) {
    return {
      status: 'smtp_not_configured',
      transport: 'smtp_relay',
      error: 'Authorize Gmail sending on request OR configure SMTP_USER and SMTP_PASS on the server.'
    };
  }

  const smtpUser = stripHeaderNewlines(String(process.env.SMTP_USER || ''));
  const safeRequesterName = stripHeaderNewlines(
    payload.requestedByDisplayName || payload.requestedByEmail
  ).replace(/["\\]/g, '');
  const safeRequesterEmail = stripHeaderNewlines(payload.requestedByEmail);

  const fromAddress =
    String(process.env.SMTP_FROM || '').trim() ||
    `"${safeRequesterName} (${safeRequesterEmail})" <${smtpUser}>`;

  const { subject, textBody, htmlBody } = buildGovernanceEmailContent(payload);

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: fromAddress,
      replyTo: safeRequesterEmail,
      to: stripHeaderNewlines(payload.toEmail),
      subject,
      text: textBody,
      html: htmlBody
    });
    return {
      status: 'sent',
      senderEmail: safeRequesterEmail,
      transport: 'smtp_relay',
      sentAt: new Date().toISOString()
    };
  } catch (err: any) {
    return {
      status: 'failed',
      senderEmail: safeRequesterEmail,
      transport: 'smtp_relay',
      error: String(err?.message || 'SMTP send failed').slice(0, 200)
    };
  }
}
