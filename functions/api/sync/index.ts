// GET /api/sync and PUT /api/sync. The sync code is in the X-Sync-Code header, never the URL.
// Logic and docs: functions/_lib/handlers.ts.
import { systemDeps, type Ctx } from '../../_lib/env.ts';
import { getRecord, notAllowed, putRecord } from '../../_lib/handlers.ts';

export const onRequestGet = (ctx: Ctx) => getRecord(ctx, systemDeps);
export const onRequestPut = (ctx: Ctx) => putRecord(ctx, systemDeps);
// Everything else, including a CORS preflight (OPTIONS), is refused without touching the database.
export const onRequest = () => notAllowed('GET, PUT');
