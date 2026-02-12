import { Request, Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { messages, sessions, users } from '../db/schema.js';
import { sendWhatsAppFlowMessage } from '../services/zap-gateway.js';

const paramsSchema = z.object({
  phone: z.string().min(1),
});

const querySchema = z.object({
  sessions: z.coerce.number().int().min(1).max(20).optional().default(5),
  messages: z.coerce.number().int().min(1).max(100).optional().default(30),
});

const resetBodySchema = z.object({
  clearProfile: z.boolean().optional().default(false),
  clearHistory: z.boolean().optional().default(true),
});

function isDebugAuthorized(req: Request): boolean {
  const debugToken = process.env.DEBUG_API_TOKEN;
  if (!debugToken) {
    return true;
  }

  const provided = req.header('x-debug-token');
  return provided === debugToken;
}

export async function handleGetUserState(req: Request, res: Response) {
  try {
    if (!isDebugAuthorized(req)) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized debug request',
      });
    }

    const { phone } = paramsSchema.parse(req.params);
    const { sessions: sessionsLimit, messages: messagesLimit } = querySchema.parse(req.query);

    const existingUsers = await db
      .select()
      .from(users)
      .where(eq(users.phone, phone))
      .limit(1);

    const user = existingUsers[0];
    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found',
      });
    }

    const [activeSession, recentSessions] = await Promise.all([
      db
        .select()
        .from(sessions)
        .where(and(eq(sessions.userId, user.id), eq(sessions.status, 'active')))
        .orderBy(desc(sessions.lastMessageAt))
        .limit(1),
      db
        .select()
        .from(sessions)
        .where(eq(sessions.userId, user.id))
        .orderBy(desc(sessions.startedAt))
        .limit(sessionsLimit),
    ]);

    const currentSession = activeSession[0] ?? null;
    const currentSessionMessages = currentSession
      ? await db
          .select()
          .from(messages)
          .where(eq(messages.sessionId, currentSession.id))
          .orderBy(desc(messages.createdAt))
          .limit(messagesLimit)
      : [];

    return res.json({
      success: true,
      data: {
        user,
        activeSession: currentSession,
        recentSessions,
        recentMessages: currentSessionMessages.reverse(),
      },
    });
  } catch (error) {
    console.error('Debug user state error:', error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: error.errors,
      });
    }

    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}

export async function handleResetUserOnboarding(req: Request, res: Response) {
  try {
    if (!isDebugAuthorized(req)) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized debug request',
      });
    }

    const { phone } = paramsSchema.parse(req.params);
    const { clearProfile, clearHistory } = resetBodySchema.parse(req.body ?? {});

    const existingUsers = await db
      .select()
      .from(users)
      .where(eq(users.phone, phone))
      .limit(1);

    const user = existingUsers[0];
    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found',
      });
    }

    const [updated] = await db
      .update(users)
      .set({
        onboardingState: 'needs_name',
        flowState: 'onboarding',
        ...(clearProfile
          ? {
              name: null,
              pixKey: null,
              profession: null,
              selfieToken: null,
              selfieConfirmed: false,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();

    let deletedMessages = 0;
    let deletedSessions = 0;

    if (clearHistory) {
      const removedMessages = await db
        .delete(messages)
        .where(eq(messages.phone, phone))
        .returning({ id: messages.id });
      deletedMessages = removedMessages.length;

      const removedSessions = await db
        .delete(sessions)
        .where(eq(sessions.userId, user.id))
        .returning({ id: sessions.id });
      deletedSessions = removedSessions.length;
    }

    return res.json({
      success: true,
      data: {
        user: updated ?? user,
        clearHistory,
        deletedMessages,
        deletedSessions,
      },
    });
  } catch (error) {
    console.error('Debug reset onboarding error:', error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: error.errors,
      });
    }

    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}

export async function handleSendOnboardingFlowPreview(req: Request, res: Response) {
  try {
    if (!isDebugAuthorized(req)) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized debug request',
      });
    }

    const { phone } = paramsSchema.parse(req.params);
    const flowId = process.env.ONBOARDING_WHATSAPP_FLOW_ID;

    if (!flowId) {
      return res.status(400).json({
        success: false,
        error: 'ONBOARDING_WHATSAPP_FLOW_ID is not configured',
      });
    }

    const mode = process.env.ONBOARDING_WHATSAPP_FLOW_MODE === 'draft' ? 'draft' : 'published';

    const sent = await sendWhatsAppFlowMessage(phone, {
      flowId,
      flowToken: `lev-debug-${phone}-${Date.now()}`,
      ctaText: 'Iniciar cadastro',
      bodyText: 'Complete seu cadastro em um formulario rapido.',
      footerText: 'Lev onboarding',
      headerText: 'Iniciar Cadastro Gratis',
      mode,
    });

    return res.json({
      success: true,
      data: {
        phone,
        flowId,
        mode,
        sent,
      },
    });
  } catch (error) {
    console.error('Debug send flow preview error:', error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: error.errors,
      });
    }

    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}
