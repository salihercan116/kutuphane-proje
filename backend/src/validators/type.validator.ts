import { z } from 'zod';
import { requiredText } from './common';

export const typeNameSchema = requiredText('Tür adı', 60);
export const typeInputSchema = z.object({ name: typeNameSchema });
