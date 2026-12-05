/**
 * Outgoing email.
 *
 *  - Production / any env with SMTP_HOST set: sends through SMTP (Gmail with an
 *    App Password, Resend, Brevo, Mailgun… all work).
 *  - Development without SMTP_HOST: prints the email (including reset links)
 *    to the console so you can test the flow without an email account.
 *  - Tests: stores emails in `outbox` so tests can read the reset link.
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

/** Emails "sent" while NODE_ENV=test (read by the test suite). */
export const outbox = [];

let transporter;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

/** Send one email. Resolves when handed to SMTP (or logged/stored). */
export async function sendMail({ to, subject, text, html }) {
  if (env.isTest) {
    outbox.push({ to, subject, text, html });
    return;
  }
  if (!env.SMTP_HOST) {
    if (env.isProd) {
      // eslint-disable-next-line no-console
      console.warn(`⚠️  SMTP_HOST is not set – email "${subject}" to ${to} was NOT sent.`);
      return;
    }
    // eslint-disable-next-line no-console
    console.log(`\n📧 [dev email – not sent]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    return;
  }
  await getTransporter().sendMail({ from: env.MAIL_FROM, to, subject, text, html });
}

/**
 * Send without making the HTTP response wait for SMTP, and never let a mail
 * failure crash the request. Also keeps response time the same whether or not
 * an account exists (so the forgot-password form can't be used to probe emails).
 */
export function sendMailInBackground(message) {
  sendMail(message).catch((err) => {
    // eslint-disable-next-line no-console
    console.error(`❌ Failed to send email "${message.subject}" to ${message.to}:`, err.message);
  });
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:480px;margin:24px auto;background:#ffffff;border-radius:16px;padding:28px">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>${bodyHtml}
<p style="font-size:12px;color:#64748b;margin-top:28px">Daily Counter</p></div></body></html>`;
}

export function resetPasswordEmail({ name, link, minutes }) {
  const text = [
    `Hi ${name},`,
    '',
    'Someone (hopefully you) asked to reset your Daily Counter password.',
    `Open this link to choose a new password. It works once and expires in ${minutes} minutes:`,
    '',
    link,
    '',
    "If you didn't ask for this, you can ignore this email – your password won't change.",
  ].join('\n');
  const html = layout(
    'Reset your password',
    `<p>Hi ${escapeHtml(name)},</p>
<p>Someone (hopefully you) asked to reset your Daily Counter password.</p>
<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold;display:inline-block">Choose a new password</a></p>
<p style="font-size:14px;color:#475569">This link works once and expires in ${minutes} minutes. If you didn't ask for this, ignore this email – your password won't change.</p>
<p style="font-size:12px;color:#64748b;word-break:break-all">${escapeHtml(link)}</p>`
  );
  return { subject: 'Reset your Daily Counter password', text, html };
}

export function passwordChangedEmail({ name, appUrl }) {
  const text = [
    `Hi ${name},`,
    '',
    'Your Daily Counter password was just changed, and all other devices were logged out.',
    '',
    `If this wasn't you, reset your password right away: ${appUrl}/forgot-password`,
  ].join('\n');
  const html = layout(
    'Your password was changed',
    `<p>Hi ${escapeHtml(name)},</p>
<p>Your Daily Counter password was just changed, and all other devices were logged out.</p>
<p style="font-size:14px;color:#475569">If this wasn't you, <a href="${escapeHtml(appUrl)}/forgot-password">reset your password right away</a>.</p>`
  );
  return { subject: 'Your Daily Counter password was changed', text, html };
}

export function verifyEmailEmail({ name, link, hours, isChange }) {
  const intro = isChange
    ? 'You asked to change the email on your Daily Counter account to this address.'
    : 'Welcome to Daily Counter! Please confirm this is your email address.';
  const after = isChange
    ? 'Your email only changes after you click the link. If you didn’t ask for this, ignore this email.'
    : 'If you didn’t create an account, you can ignore this email.';
  const text = [`Hi ${name},`, '', intro, `Open this link to confirm (it expires in ${hours} hours):`, '', link, '', after].join('\n');
  const html = layout(
    isChange ? 'Confirm your new email' : 'Confirm your email',
    `<p>Hi ${escapeHtml(name)},</p>
<p>${escapeHtml(intro)}</p>
<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold;display:inline-block">Confirm email</a></p>
<p style="font-size:14px;color:#475569">This link expires in ${hours} hours. ${escapeHtml(after)}</p>
<p style="font-size:12px;color:#64748b;word-break:break-all">${escapeHtml(link)}</p>`
  );
  return { subject: isChange ? 'Confirm your new Daily Counter email' : 'Confirm your Daily Counter email', text, html };
}

export function emailChangedEmail({ name, newEmail, appUrl }) {
  const text = [
    `Hi ${name},`,
    '',
    `The email on your Daily Counter account was changed to ${newEmail}. You'll log in with the new email from now on.`,
    '',
    `If this wasn't you, contact us right away and reset your password: ${appUrl}/forgot-password`,
  ].join('\n');
  const html = layout(
    'Your email was changed',
    `<p>Hi ${escapeHtml(name)},</p>
<p>The email on your Daily Counter account was changed to <strong>${escapeHtml(newEmail)}</strong>. You'll log in with the new email from now on.</p>
<p style="font-size:14px;color:#475569">If this wasn't you, contact us right away.</p>`
  );
  return { subject: 'Your Daily Counter email was changed', text, html };
}

export function accountDeletedEmail({ name }) {
  const text = [
    `Hi ${name},`,
    '',
    'Your Daily Counter account and all of its counts have been permanently deleted.',
    '',
    'Thanks for using Daily Counter. You can create a new account any time.',
  ].join('\n');
  const html = layout(
    'Your account was deleted',
    `<p>Hi ${escapeHtml(name)},</p>
<p>Your Daily Counter account and all of its counts have been permanently deleted.</p>
<p style="font-size:14px;color:#475569">Thanks for using Daily Counter. You can create a new account any time.</p>`
  );
  return { subject: 'Your Daily Counter account was deleted', text, html };
}
