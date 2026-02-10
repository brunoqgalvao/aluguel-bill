import { Request, Response } from 'express';
import { z } from 'zod';
import { processChatMessage } from '../services/chat.js';

const chatRequestSchema = z.object({
  phone: z.string().min(1),
  message: z.string().min(1),
});

export async function handleChat(req: Request, res: Response) {
  try {
    const { phone, message } = chatRequestSchema.parse(req.body);
    const result = await processChatMessage(phone, message);

    res.json({
      success: true,
      message: result.assistantMessage,
      meta: result.meta,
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
