import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { authSessions, ownerCredentials } from './db/schema.js';
import type { AppConfig } from './config.js';

export const SESSION_COOKIE = 'recipe_lab_session';

export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

const DEMO_SESSION_ID = 'demo-session';

export function registerAuthentication(fastify: FastifyInstance, config: AppConfig) {
  fastify.decorateRequest('ownerSessionId', null);

  fastify.addHook('onRequest', async (request) => {
    // Cookieless bypass for Hub iframe embeds (SameSite=strict cookies fail cross-site).
    if (config.demoMode) {
      request.ownerSessionId = DEMO_SESSION_ID;
      return;
    }
    request.ownerSessionId = await resolveSession(request, fastify);
  });

  fastify.decorate('requireOwner', async (request, reply) => {
    if (config.demoMode || request.ownerSessionId) return;
    return reply.code(401).send({
      error: 'UNAUTHENTICATED',
      message: 'Sign in to continue.',
    });
  });

  fastify.post('/api/auth/setup', async (request, reply) => {
    if (config.demoMode) {
      return reply.code(403).send({
        error: 'DEMO_MODE',
        message: 'Owner setup is disabled in the sandbox demo.',
      });
    }
    const { credentialsSchema } = await import('@recipe-lab/shared');
    const { password } = credentialsSchema.parse(request.body);
    const existing = await fastify.database.orm.select().from(ownerCredentials).limit(1);
    if (existing.length > 0) {
      return reply.code(409).send({
        error: 'ALREADY_CONFIGURED',
        message: 'Owner setup is already complete.',
      });
    }

    const now = new Date();
    const passwordHash = await hash(password);
    const session = createSession(now, config.sessionDays, request);

    fastify.database.orm.transaction((transaction) => {
      transaction
        .insert(ownerCredentials)
        .values({
          id: 1,
          passwordHash,
          passwordChangedAt: now.toISOString(),
          createdAt: now.toISOString(),
        })
        .run();
      transaction.insert(authSessions).values(session.record).run();
    });

    setSessionCookie(reply, session.token, session.expiresAt, config);
    return reply.code(201).send(statusResponse(true, false, session.expiresAt));
  });

  fastify.post('/api/auth/login', async (request, reply) => {
    if (config.demoMode) {
      return statusResponse(true, false, null);
    }
    const { credentialsSchema } = await import('@recipe-lab/shared');
    const { password } = credentialsSchema.parse(request.body);
    const [credentials] = await fastify.database.orm.select().from(ownerCredentials).limit(1);
    if (!credentials) {
      return reply.code(409).send({
        error: 'SETUP_REQUIRED',
        message: 'Complete owner setup before signing in.',
      });
    }

    if (!(await verify(credentials.passwordHash, password))) {
      return reply.code(401).send({ error: 'INVALID_PASSWORD', message: 'Password is incorrect.' });
    }

    const now = new Date();
    const session = createSession(now, config.sessionDays, request);
    await fastify.database.orm.insert(authSessions).values(session.record);
    setSessionCookie(reply, session.token, session.expiresAt, config);
    return statusResponse(true, false, session.expiresAt);
  });

  fastify.get('/api/auth/status', async (request) => {
    if (config.demoMode) {
      return statusResponse(true, false, null);
    }
    const [credentials] = await fastify.database.orm
      .select({ id: ownerCredentials.id })
      .from(ownerCredentials)
      .limit(1);
    if (!request.ownerSessionId) return statusResponse(false, !credentials, null);
    const [session] = await fastify.database.orm
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.id, request.ownerSessionId))
      .limit(1);
    return {
      authenticated: Boolean(session),
      setupRequired: false,
      expiresAt: session?.expiresAt ?? null,
    };
  });

  fastify.post('/api/auth/logout', { preHandler: fastify.requireOwner }, async (request, reply) => {
    if (config.demoMode) {
      return reply.code(204).send();
    }
    if (request.ownerSessionId) {
      await fastify.database.orm
        .update(authSessions)
        .set({ revokedAt: new Date().toISOString() })
        .where(eq(authSessions.id, request.ownerSessionId));
    }
    reply.clearCookie(SESSION_COOKIE, cookieOptions(config));
    return reply.code(204).send();
  });

  fastify.post(
    '/api/auth/change-password',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      if (config.demoMode) {
        return reply.code(403).send({
          error: 'DEMO_MODE',
          message: 'Password changes are disabled in the sandbox demo.',
        });
      }
      const body = request.body as { currentPassword?: unknown; newPassword?: unknown };
      const { passwordSchema } = await import('@recipe-lab/shared');
      const currentPassword = passwordSchema.parse(body.currentPassword);
      const newPassword = passwordSchema.parse(body.newPassword);
      const [credentials] = await fastify.database.orm.select().from(ownerCredentials).limit(1);
      if (!credentials || !(await verify(credentials.passwordHash, currentPassword))) {
        return reply
          .code(401)
          .send({ error: 'INVALID_PASSWORD', message: 'Current password is incorrect.' });
      }

      const now = new Date();
      const passwordHash = await hash(newPassword);
      const session = createSession(now, config.sessionDays, request);
      fastify.database.orm.transaction((transaction) => {
        transaction
          .update(ownerCredentials)
          .set({
            passwordHash,
            passwordChangedAt: now.toISOString(),
          })
          .where(eq(ownerCredentials.id, 1))
          .run();
        transaction
          .update(authSessions)
          .set({ revokedAt: now.toISOString() })
          .where(isNull(authSessions.revokedAt))
          .run();
        transaction.insert(authSessions).values(session.record).run();
      });

      setSessionCookie(reply, session.token, session.expiresAt, config);
      return statusResponse(true, false, session.expiresAt);
    },
  );
}

async function resolveSession(request: FastifyRequest, fastify: FastifyInstance) {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;

  const now = new Date().toISOString();
  const [session] = await fastify.database.orm
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.tokenHash, tokenHash(token)),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, now),
      ),
    )
    .limit(1);
  if (!session) return null;

  await fastify.database.orm
    .update(authSessions)
    .set({ lastSeenAt: now })
    .where(eq(authSessions.id, session.id));
  return session.id;
}

function createSession(now: Date, durationDays: number, request: FastifyRequest) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + durationDays * 86_400_000);
  const userAgent = request.headers['user-agent']?.slice(0, 240) || 'Unknown device';
  return {
    token,
    expiresAt,
    record: {
      id: randomUUID(),
      tokenHash: tokenHash(token),
      deviceLabel: userAgent,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      lastSeenAt: now.toISOString(),
    },
  };
}

function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: Date,
  config: AppConfig,
) {
  reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions(config), expires: expiresAt });
}

function cookieOptions(config: AppConfig) {
  return {
    path: config.cookiePath,
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: config.secureCookie,
  };
}

function statusResponse(authenticated: boolean, setupRequired: boolean, expiresAt: Date | null) {
  return { authenticated, setupRequired, expiresAt: expiresAt?.toISOString() ?? null };
}
