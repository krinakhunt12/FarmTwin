import type { AlertSeverity, AlertType } from '@farmtwin/shared-types';
import { Notification, User } from '../models';
import { emitUserEvent } from '../sockets';
import { sendMail } from './mail.service';
import { getSettings } from './settings.service';

export interface AlertInput {
  userId: string;
  farmId: string;
  plotId?: string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
}

/** Creates a notification unless the same farm/plot/type fired within the cooldown. */
export async function raiseAlert(input: AlertInput) {
  const user = await User.findById(input.userId);
  if (!user) return null;
  const prefs = user.notificationPrefs;
  if (prefs?.criticalOnly && input.severity !== 'critical') return null;
  if (prefs && !prefs.inApp && !prefs.email) return null;

  const dedupeKey = `${input.farmId}:${input.plotId ?? 'farm'}:${input.type}`;
  const { alertCooldownMinutes } = await getSettings();
  const cutoff = new Date(Date.now() - alertCooldownMinutes * 60000);
  if (await Notification.exists({ userId: input.userId, dedupeKey, createdAt: { $gte: cutoff } })) return null;

  const doc = await Notification.create({ ...input, dedupeKey, isRead: prefs ? !prefs.inApp : false });
  if (!prefs || prefs.inApp) {
    // Sent to the user's private room only, so each alert arrives once.
    emitUserEvent(input.userId, 'alert:created', {
      farmId: input.farmId,
      id: doc._id.toString(),
      type: doc.type,
      severity: doc.severity,
      title: doc.title,
      message: doc.message,
      createdAt: doc.createdAt.toISOString(),
    });
  }
  if (prefs?.email) void sendMail(user.email, `FarmTwin alert: ${input.title}`, `${input.message}\n\n(Simulated data)`);
  return doc;
}
