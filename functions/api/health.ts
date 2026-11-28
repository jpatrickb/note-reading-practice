// GET /api/health: 200 when the database binding works, 503 when it doesn't (smoke tests, #40).
import type { Ctx } from '../_lib/env.ts';
import { health, notAllowed } from '../_lib/handlers.ts';

export const onRequestGet = (ctx: Ctx) => health(ctx);
export const onRequest = () => notAllowed('GET');
