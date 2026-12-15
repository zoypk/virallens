import { z } from 'zod';

export const idSchema = z.uuid();
const revisionSchema = z.string().regex(/^\d+$/);
const dateSchema = z.iso.datetime({ offset: true });

export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string(), retryable: z.boolean() }),
});

export const limitsSchema = z.object({
  maxUploadBytes: z.number().int().positive(),
  maxPdfPages: z.number().int().positive(),
  maxOcrPages: z.number().int().nonnegative().default(0),
  maxDocumentsPerUser: z.number().int().positive(),
  maxBytesPerUser: z.number().int().positive(),
});

export const publicConfigSchema = z.object({ limits: limitsSchema, aiConfigured: z.boolean() });

export const jobSchema = z.object({
  id: idSchema,
  phase: z.enum(['queued', 'extracting', 'chunking', 'embedding', 'publishing', 'retry_wait', 'failed', 'cancelled', 'done']),
  pagesDone: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative().nullable(),
  chunksDone: z.number().int().nonnegative(),
  totalChunks: z.number().int().nonnegative().nullable(),
  errorCode: z.string().nullable(),
  retryable: z.boolean(),
});

export const documentSchema = z.object({
  id: idSchema,
  displayName: z.string(),
  version: z.number().int().positive(),
  status: z.enum(['processing', 'updating', 'ready', 'failed']),
  pageCount: z.number().int().positive().nullable(),
  warnings: z.array(z.string()),
  job: jobSchema.nullable(),
  updatedAt: dateSchema,
});

export const librarySchema = publicConfigSchema.extend({
  revision: revisionSchema,
  documents: z.array(documentSchema),
  usage: z.object({ documents: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() }),
});

export const documentResponseSchema = z.object({ document: documentSchema });
export const jobResponseSchema = z.object({ job: jobSchema });
export const acceptedSchema = documentResponseSchema.extend({ jobId: idSchema, libraryRevision: revisionSchema });
export const deletionSchema = z.object({ libraryRevision: revisionSchema, historyCleared: z.literal(true) });

const pageSchema = z.object({
  documentId: idSchema,
  version: z.number().int().positive(),
  page: z.number().int().positive(),
  ocr: z.boolean().default(false),
  text: z.string(),
});
export const pageResponseSchema = z.object({ page: pageSchema });

export const scopeSchema = z.union([z.literal('all'), z.array(idSchema).min(1).max(100)]);
export const newConversationSchema = z.object({ scope: scopeSchema }).strict();
export const conversationSchema = z.object({
  id: idSchema,
  scope: scopeSchema,
  title: z.string(),
  updatedAt: dateSchema,
});
export const conversationResponseSchema = z.object({ conversation: conversationSchema });
export const conversationListSchema = z.object({ conversations: z.array(conversationSchema), nextCursor: idSchema.nullable() });

export const questionSchema = z.object({
  question: z.string().trim().min(1).max(1000).refine((question) => !question.includes('\u0000')),
  clientRequestId: idSchema,
}).strict();

const citationSchema = pageSchema.omit({ text: true }).extend({ id: idSchema, displayName: z.string(), excerpt: z.string() });
export const citationResponseSchema = z.object({ citation: citationSchema });

export const answerSchema = z.object({
  messageId: idSchema,
  libraryRevision: revisionSchema,
  status: z.enum(['answered', 'conflict', 'abstained']),
  claims: z.array(z.object({ text: z.string(), citationIds: z.array(idSchema) })),
  citations: z.array(citationSchema),
});

const messageBase = z.object({ id: idSchema, createdAt: dateSchema });
export const messageSchema = z.discriminatedUnion('role', [
  messageBase.extend({ role: z.literal('user'), text: z.string() }),
  messageBase.extend({ role: z.literal('assistant'), answer: answerSchema }),
]);

export const conversationDetailSchema = conversationResponseSchema.extend({ messages: z.array(messageSchema) });

export type Job = z.infer<typeof jobSchema>;
export type DocumentSummary = z.infer<typeof documentSchema>;
export type Library = z.infer<typeof librarySchema>;
export type Scope = z.infer<typeof scopeSchema>;
export type Conversation = z.infer<typeof conversationSchema>;
export type Citation = z.infer<typeof citationSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type Message = z.infer<typeof messageSchema>;
