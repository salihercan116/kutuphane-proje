import { z } from 'zod';
import { idParam, requiredText } from './common';

const typeName = requiredText('Tür adı', 60);

/** Kategori penceresi kategoriyi türleriyle birlikte gönderir; listede olmayan mevcut türler silinir */
export const categoryInputSchema = z.object({
  name: requiredText('Kategori adı', 60),
  types: z
    .array(z.object({ id: idParam.optional(), name: typeName }))
    .max(100, 'Bir kategoride en fazla 100 tür olabilir.')
    .default([]),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;
