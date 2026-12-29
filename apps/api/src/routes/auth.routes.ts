import { Router } from 'express';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
} from '@farmtwin/validation';
import bcrypt from 'bcryptjs';
import { env } from '../config/env';
import { RefreshToken, User } from '../models';
import {
  authenticate,
  authLimiter,
  refreshLimiter,
  requireTrustedOrigin,
  validate,
  writeAuditLog,
} from '../middleware';
import { sendMail } from '../services/mail.service';
import {
  deleteUserAccount,
  loginUser,
  registerUser,
  revokeRefreshToken,
  rotateRefreshToken,
  sanitizeUser,
} from '../services/auth.service';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { generateRandomToken, hashToken, parseDurationMs } from '../utils/tokens';

const REFRESH_COOKIE = 'ft_refresh';

function sendVerificationMail(email: string, token: string) {
  return sendMail(email, 'Verify your FarmTwin email', `Confirm your address:\n${env.clientUrl}/verify-email?token=${token}`);
}

function setRefreshCookie(res: import('express').Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: `${env.apiPrefix}/auth`,
    maxAge: parseDurationMs(env.jwtRefreshExpiresIn),
  });
}

function clearRefreshCookie(res: import('express').Response) {
  res.clearCookie(REFRESH_COOKIE, { path: `${env.apiPrefix}/auth` });
}

export const authRouter = Router();

authRouter.post(
  '/register',
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const result = await registerUser(req.body, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setRefreshCookie(res, result.tokens.refreshToken);
    void sendVerificationMail(result.user.email, result.emailVerificationToken);
    await writeAuditLog(req, 'AUTH_REGISTER', 'User', result.user.id, { email: result.user.email });
    sendSuccess(
      res,
      {
        user: result.user,
        accessToken: result.tokens.accessToken,
        // Returned in non-production for easy verification without an SMTP server
        ...(env.exposeDevTokens ? { verificationTokenPreview: result.emailVerificationToken } : {}),
      },
      201,
      { message: 'Account created successfully.' }
    );
  })
);

authRouter.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const result = await loginUser(req.body.email, req.body.password, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setRefreshCookie(res, result.tokens.refreshToken);
    await writeAuditLog(req, 'AUTH_LOGIN', 'User', result.user.id, { email: result.user.email });
    sendSuccess(res, { user: result.user, accessToken: result.tokens.accessToken });
  })
);

authRouter.post(
  '/refresh',
  requireTrustedOrigin,
  refreshLimiter,
  asyncHandler(async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!raw) throw ApiError.unauthorized('Refresh cookie missing');
    const result = await rotateRefreshToken(raw, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setRefreshCookie(res, result.tokens.refreshToken);
    sendSuccess(res, { user: result.user, accessToken: result.tokens.accessToken });
  })
);

authRouter.post(
  '/logout',
  requireTrustedOrigin,
  asyncHandler(async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    await revokeRefreshToken(raw);
    clearRefreshCookie(res);
    sendSuccess(res, { loggedOut: true });
  })
);

authRouter.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const token = String(req.body?.token ?? '');
    if (!token) throw ApiError.badRequest('Verification token required');
    const user = await User.findOne({ emailVerificationToken: hashToken(token) }).select('+emailVerificationToken');
    if (!user) throw ApiError.badRequest('Invalid or expired verification token');
    user.emailVerified = true;
    user.emailVerificationToken = undefined;
    await user.save();
    sendSuccess(res, { verified: true });
  })
);

authRouter.post(
  '/resend-verification',
  authLimiter,
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user!.sub);
    if (!user) throw ApiError.notFound('User not found');
    if (user.emailVerified) return sendSuccess(res, { alreadyVerified: true });
    const token = generateRandomToken(24);
    user.emailVerificationToken = hashToken(token);
    await user.save();
    await sendVerificationMail(user.email, token);
    sendSuccess(res, { sent: true, ...(env.exposeDevTokens ? { verificationTokenPreview: token } : {}) });
  })
);

authRouter.post(
  '/forgot-password',
  authLimiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findOne({ email: req.body.email });
    let previewToken: string | undefined;
    if (user) {
      previewToken = generateRandomToken(24);
      user.passwordResetToken = hashToken(previewToken);
      user.passwordResetExpires = new Date(Date.now() + 3600 * 1000);
      await user.save();
      void sendMail(user.email, 'Reset your FarmTwin password',
        `Open this link within one hour to choose a new password:\n${env.clientUrl}/reset-password?token=${previewToken}`);
    }
    sendSuccess(res, {
      message: 'If an account matches that email, a password reset link has been generated.',
      ...(env.exposeDevTokens && previewToken ? { resetTokenPreview: previewToken } : {}),
    });
  })
);

authRouter.post(
  '/reset-password',
  authLimiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findOne({
      passwordResetToken: hashToken(req.body.token),
      passwordResetExpires: { $gt: new Date() },
    }).select('+passwordResetToken +passwordResetExpires');
    if (!user) throw ApiError.badRequest('Reset token is invalid or expired');
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 10);
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    await RefreshToken.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
    sendSuccess(res, { reset: true });
  })
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user!.sub);
    if (!user) throw ApiError.notFound('User not found');
    sendSuccess(res, sanitizeUser(user));
  })
);

authRouter.get(
  '/sessions',
  authenticate,
  asyncHandler(async (req, res) => {
    const sessions = await RefreshToken.find({ userId: req.user!.sub, revokedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .select('userAgent ipAddress createdAt expiresAt familyId');
    sendSuccess(res, sessions);
  })
);

authRouter.delete(
  '/sessions/:familyId',
  authenticate,
  asyncHandler(async (req, res) => {
    await RefreshToken.updateMany(
      { userId: req.user!.sub, familyId: req.params.familyId },
      { $set: { revokedAt: new Date() } }
    );
    sendSuccess(res, { revoked: true });
  })
);

export const userRouter = Router();

userRouter.use(authenticate);

userRouter.patch(
  '/profile',
  validate(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findByIdAndUpdate(req.user!.sub, { $set: req.body }, { new: true });
    if (!user) throw ApiError.notFound('User not found');
    sendSuccess(res, sanitizeUser(user));
  })
);

userRouter.patch(
  '/preferences',
  asyncHandler(async (req, res) => {
    const update: Record<string, unknown> = {};
    if (req.body.notificationPrefs) update.notificationPrefs = req.body.notificationPrefs;
    if (Array.isArray(req.body.dashboardLayout)) update.dashboardLayout = req.body.dashboardLayout;
    if (req.body.language && ['en', 'hi', 'gu'].includes(req.body.language)) update.language = req.body.language;
    const user = await User.findByIdAndUpdate(req.user!.sub, { $set: update }, { new: true });
    if (!user) throw ApiError.notFound('User not found');
    sendSuccess(res, sanitizeUser(user));
  })
);

userRouter.delete(
  '/account',
  asyncHandler(async (req, res) => {
    const me = await User.findById(req.user!.sub).select('+passwordHash');
    if (!me || !(await bcrypt.compare(String(req.body?.password ?? ''), me.passwordHash))) {
      throw ApiError.badRequest('Enter your current password to delete the account');
    }
    await writeAuditLog(req, 'USER_DELETE_ACCOUNT', 'User', req.user!.sub);
    await deleteUserAccount(req.user!.sub);
    clearRefreshCookie(res);
    sendSuccess(res, { deleted: true });
  })
);
