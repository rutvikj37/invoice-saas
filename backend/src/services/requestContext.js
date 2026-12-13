import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request context (currently the branch being worked in), read by audit logging. */
export const branchContext = new AsyncLocalStorage();
