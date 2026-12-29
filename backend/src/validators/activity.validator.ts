import { z } from 'zod';
import { pageSchema, pageSizeSchema } from './common';

const dayParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

export const activityQuerySchema = z.object({
  action: z
    .string()
    .regex(/^[A-Z_]{2,40}$/)
    .optional()
    .catch(undefined),
  user: z.string().max(100).optional().catch(undefined),
  from: dayParam,
  to: dayParam,
  q: z.string().max(200).optional().catch(undefined),
  page: pageSchema,
  pageSize: pageSizeSchema,
});
