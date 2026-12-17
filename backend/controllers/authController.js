import bcrypt from 'bcrypt';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';

const BCRYPT_ROUNDS = 12;
const MAX_REFRESH_TOKENS = 5;

function issueTokenPair(user) {
  const payload = { id: user._id, email: user.email, role: user.role };
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken(payload),
  };
}

export async function signup(req, res, next) {
  try {
    const { name, email, password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      throw new AppError('An account with this email already exists.', 409, 'EMAIL_IN_USE');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = new User({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: 'user',
    });

    const { accessToken, refreshToken } = issueTokenPair(user);
    user.refreshTokenHashes = [hashToken(refreshToken)];
    await user.save();

    return res.status(201).json({
      user: user.toSafeJSON(),
      accessToken,
      refreshToken,
    });
  } catch (err) {
    return next(err);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash +refreshTokenHashes');
    if (!user) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const { accessToken, refreshToken } = issueTokenPair(user);
    const nextHashes = [...(user.refreshTokenHashes || []), hashToken(refreshToken)].slice(
      -MAX_REFRESH_TOKENS
    );
    user.refreshTokenHashes = nextHashes;
    await user.save();

    return res.status(200).json({
      user: user.toSafeJSON(),
      accessToken,
      refreshToken,
    });
  } catch (err) {
    return next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const { refreshToken } = req.body;

    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      throw new AppError('Invalid or expired refresh token.', 401, 'INVALID_REFRESH_TOKEN');
    }

    const tokenHash = hashToken(refreshToken);
    const user = await User.findById(decoded.sub).select('+refreshTokenHashes');
    if (!user || !(user.refreshTokenHashes || []).includes(tokenHash)) {
      throw new AppError('Refresh token has been revoked or is invalid.', 401, 'INVALID_REFRESH_TOKEN');
    }

    const nextTokens = issueTokenPair(user);
    const remaining = user.refreshTokenHashes.filter((h) => h !== tokenHash);
    user.refreshTokenHashes = [...remaining, hashToken(nextTokens.refreshToken)].slice(
      -MAX_REFRESH_TOKENS
    );
    await user.save();

    return res.status(200).json({
      accessToken: nextTokens.accessToken,
      refreshToken: nextTokens.refreshToken,
    });
  } catch (err) {
    return next(err);
  }
}

export async function logout(req, res, next) {
  try {
    const { refreshToken } = req.body || {};
    const user = await User.findById(req.user.id).select('+refreshTokenHashes');

    if (user) {
      if (refreshToken) {
        const tokenHash = hashToken(refreshToken);
        user.refreshTokenHashes = (user.refreshTokenHashes || []).filter((h) => h !== tokenHash);
      } else {
        user.refreshTokenHashes = [];
      }
      await user.save();
    }

    return res.status(200).json({ message: 'Logged out successfully.' });
  } catch (err) {
    return next(err);
  }
}

export async function profile(req, res, next) {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    return res.status(200).json({ user: user.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}
