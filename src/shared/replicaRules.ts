// src/shared/replicaRules.ts

// Caches and generated junk stay put, manifests are rebuilt on each side, and a client must never overwrite tool permissions.
const EXCLUDED = /^(kv_caches|screenshots|output_files|multiplayer_)|(^|\/)manifest\.json$|^tool_permissions\.json$/i;

/** Whether a path relative to user_data is copied between the host and its clients. */
export const isSyncable = (relativePath: string): boolean => relativePath !== '' && !EXCLUDED.test(relativePath);
