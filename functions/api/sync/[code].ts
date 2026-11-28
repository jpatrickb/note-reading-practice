// GET /api/sync/<code> and PUT /api/sync/<code>. Logic and docs: functions/_lib/handlers.ts.
import { systemDeps, type Ctx } from '../../_lib/env.ts';
import { getRecord, notAllowed, putRecord } from '../../_lib/handlers.ts';

export const onRequestGet = (ctx: Ctx) => getRecord(ctx, systemDeps);
export const onRequestPut = (ctx: Ctx) => putRecord(ctx, systemDeps);
export const onRequest = () => notAllowed('GET, PUT');
