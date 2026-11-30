// POST /api/sync/batch: records for up to 60 sync codes (the teacher page). See functions/_lib/handlers.ts.
import { systemDeps, type Ctx } from '../../_lib/env.ts';
import { batchRecords, notAllowed } from '../../_lib/handlers.ts';

export const onRequestPost = (ctx: Ctx) => batchRecords(ctx, systemDeps);
export const onRequest = () => notAllowed('POST');
