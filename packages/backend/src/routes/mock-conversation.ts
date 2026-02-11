import { Request, Response } from 'express';
import { z } from 'zod';
import { processIncomingWhatsAppMessages } from './whatsapp.js';
import {
  buildMockConversationTranscript,
  isMockPhone,
  listMockConversationEvents,
  recordMockTurnEvent,
  type MockTurnKind,
} from '../services/mock-conversation.js';

const mockTurnSchema = z.discriminatedUnion('kind', [
  z.object({
    phone: z.string().min(1),
    kind: z.literal('text'),
    text: z.string().min(1),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('button_reply'),
    id: z.string().min(1),
    title: z.string().min(1),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('list_reply'),
    id: z.string().min(1),
    title: z.string().min(1),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('flow_reply'),
    responseJson: z.record(z.string(), z.unknown()),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('audio'),
    base64: z.string().min(1),
    mimeType: z.string().min(1),
    transcription: z.string().optional(),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('image'),
    base64: z.string().min(1),
    mimeType: z.string().min(1),
    caption: z.string().optional(),
  }),
  z.object({
    phone: z.string().min(1),
    kind: z.literal('document'),
    base64: z.string().min(1),
    mimeType: z.string().min(1),
    filename: z.string().optional(),
    caption: z.string().optional(),
  }),
]);

const eventsQuerySchema = z.object({
  phone: z.string().min(1),
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const transcriptQuerySchema = z.object({
  phone: z.string().min(1),
  format: z.enum(['llm_prompt', 'jsonl']).optional(),
});

function generateInboundMessageId(): string {
  return `mock-turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildInboundMessageFromTurn(turn: z.infer<typeof mockTurnSchema>, messageId: string): Record<string, unknown> {
  const base = {
    from: turn.phone,
    id: messageId,
    timestamp: String(Math.floor(Date.now() / 1000)),
  };

  if (turn.kind === 'text') {
    return {
      ...base,
      type: 'text',
      text: { body: turn.text },
    };
  }

  if (turn.kind === 'button_reply') {
    return {
      ...base,
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: {
          id: turn.id,
          title: turn.title,
        },
      },
    };
  }

  if (turn.kind === 'list_reply') {
    return {
      ...base,
      type: 'interactive',
      interactive: {
        type: 'list_reply',
        list_reply: {
          id: turn.id,
          title: turn.title,
        },
      },
    };
  }

  if (turn.kind === 'audio') {
    return {
      ...base,
      type: 'audio',
      audio: {
        id: `mock-audio-${messageId}`,
        mime_type: turn.mimeType,
        mock_base64: turn.base64,
        ...(turn.transcription ? { mock_transcription: turn.transcription } : {}),
      },
    };
  }

  if (turn.kind === 'image') {
    return {
      ...base,
      type: 'image',
      image: {
        id: `mock-image-${messageId}`,
        mime_type: turn.mimeType,
        mock_base64: turn.base64,
        ...(turn.caption ? { caption: turn.caption } : {}),
      },
    };
  }

  if (turn.kind === 'document') {
    return {
      ...base,
      type: 'document',
      document: {
        id: `mock-document-${messageId}`,
        mime_type: turn.mimeType,
        mock_base64: turn.base64,
        filename: turn.filename || 'mock-document',
        ...(turn.caption ? { caption: turn.caption } : {}),
      },
    };
  }

  return {
    ...base,
    type: 'interactive',
    interactive: {
      type: 'nfm_reply',
      nfm_reply: {
        response_json: turn.responseJson,
      },
    },
  };
}

function buildTurnPayloadForEvents(turn: z.infer<typeof mockTurnSchema>): {
  kind: MockTurnKind;
  payload: Record<string, unknown>;
} {
  if (turn.kind === 'text') {
    return {
      kind: turn.kind,
      payload: { text: turn.text },
    };
  }

  if (turn.kind === 'button_reply' || turn.kind === 'list_reply') {
    return {
      kind: turn.kind,
      payload: {
        id: turn.id,
        title: turn.title,
      },
    };
  }

  if (turn.kind === 'audio') {
    return {
      kind: turn.kind,
      payload: {
        mimeType: turn.mimeType,
        transcription: turn.transcription ?? '',
      },
    };
  }

  if (turn.kind === 'image') {
    return {
      kind: turn.kind,
      payload: {
        mimeType: turn.mimeType,
        caption: turn.caption ?? '',
      },
    };
  }

  if (turn.kind === 'document') {
    return {
      kind: turn.kind,
      payload: {
        mimeType: turn.mimeType,
        filename: turn.filename ?? '',
        caption: turn.caption ?? '',
      },
    };
  }

  return {
    kind: turn.kind,
    payload: {
      responseJson: turn.responseJson,
    },
  };
}

export async function handleMockConversationTurn(req: Request, res: Response) {
  try {
    const turn = mockTurnSchema.parse(req.body);

    if (!isMockPhone(turn.phone)) {
      return res.status(400).json({
        success: false,
        error: 'Phone must use mock prefix (e.g. mock:5511991625959)',
      });
    }

    const messageId = generateInboundMessageId();
    const inboundMessage = buildInboundMessageFromTurn(turn, messageId);
    const turnEventPayload = buildTurnPayloadForEvents(turn);
    const recordedEvent = recordMockTurnEvent(turn.phone, turnEventPayload.kind, turnEventPayload.payload);

    void processIncomingWhatsAppMessages([inboundMessage]).catch((error) => {
      console.error('[MockConversation] Failed to process turn:', error);
    });

    res.json({
      success: true,
      accepted: true,
      messageId,
      cursor: recordedEvent.cursor,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request body',
        details: error.errors,
      });
    }

    console.error('[MockConversation] Turn endpoint error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}

export function handleMockConversationEvents(req: Request, res: Response) {
  try {
    const query = eventsQuerySchema.parse(req.query);

    if (!isMockPhone(query.phone)) {
      return res.status(400).json({
        success: false,
        error: 'Phone must use mock prefix (e.g. mock:5511991625959)',
      });
    }

    const { events, nextCursor } = listMockConversationEvents(query.phone, {
      after: query.after,
      limit: query.limit,
    });

    res.json({
      success: true,
      phone: query.phone,
      after: query.after ?? 0,
      nextCursor,
      events,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid query params',
        details: error.errors,
      });
    }

    console.error('[MockConversation] Events endpoint error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}

export function handleMockConversationTranscript(req: Request, res: Response) {
  try {
    const query = transcriptQuerySchema.parse(req.query);

    if (!isMockPhone(query.phone)) {
      return res.status(400).json({
        success: false,
        error: 'Phone must use mock prefix (e.g. mock:5511991625959)',
      });
    }

    const format = query.format ?? 'llm_prompt';
    const transcript = buildMockConversationTranscript(query.phone, format);

    if (format === 'jsonl') {
      res.type('text/plain').send(transcript);
      return;
    }

    res.json({
      success: true,
      phone: query.phone,
      format,
      transcript,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: 'Invalid query params',
        details: error.errors,
      });
    }

    console.error('[MockConversation] Transcript endpoint error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
}
