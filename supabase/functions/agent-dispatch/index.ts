import { loadDispatchDeps } from './config.ts';
import { createHandler } from './handler.ts';

Deno.serve(createHandler(loadDispatchDeps()));
