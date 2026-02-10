import { Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { db } from '../db/index.js';
import { messages } from '../db/schema.js';
import { desc, eq } from 'drizzle-orm';
import { wsManager } from '../ws.js';
import { z } from 'zod';

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const chatRequestSchema = z.object({
  phone: z.string().min(1),
  message: z.string().min(1),
});

const SYSTEM_PROMPT = `Você é o assistente financeiro do CarCap. Ajude o usuário a gerenciar seus recebíveis, cobranças e clientes. Seja profissional mas amigável.`;

export async function handleChat(req: Request, res: Response) {
  try {
    const { phone, message } = chatRequestSchema.parse(req.body);

    // Save user message
    await db.insert(messages).values({
      phone,
      role: 'user',
      content: message,
    });

    // Load conversation history (last 20 messages)
    const history = await db
      .select()
      .from(messages)
      .where(eq(messages.phone, phone))
      .orderBy(desc(messages.createdAt))
      .limit(20);

    // Reverse to get chronological order
    const conversationHistory = history.reverse();

    // Build Claude messages format
    const claudeMessages: Anthropic.MessageParam[] = conversationHistory.map((msg) => ({
      role: msg.role as 'user' | 'assistant',
      content: msg.content,
    }));

    // Call Claude API
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages: claudeMessages,
    });

    const assistantMessage = response.content[0].type === 'text'
      ? response.content[0].text
      : '';

    // Save assistant response
    await db.insert(messages).values({
      phone,
      role: 'assistant',
      content: assistantMessage,
    });

    // Broadcast via WebSocket
    wsManager.broadcast(phone, {
      role: 'assistant',
      content: assistantMessage,
      timestamp: new Date().toISOString(),
    });

    res.json({
      success: true,
      message: assistantMessage,
    });
  } catch (error) {
    console.error('Chat error:', error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: error.errors,
      });
    }

    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}
