import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';

const transport = env.smtpUrl ? nodemailer.createTransport(env.smtpUrl) : null;

/** Sends mail when SMTP_URL is configured; otherwise only records that nothing was sent. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!transport) {
    if (!env.isTest) logger.info('Email not sent (SMTP_URL is not configured)', { subject });
    return;
  }
  try {
    await transport.sendMail({ from: env.mailFrom, to, subject, text });
  } catch (err) {
    logger.error('Email delivery failed', { subject, err: String(err) });
  }
}
