/**
 * More memory (resident, in bytes) than the server should take: the dashboard's line and an alert
 * (alerts.ts). A reload has two servers under the unit's one MemoryMax for a moment, some 590 MB as
 * every machine has 1 GB, and past that the kernel swaps them out, which is slow for everyone on, and
 * ends them if that's not enough: so about half of it.
 * Resident memory leaves out what's swapped out already.
 */
export const MEMORY_GUIDE = 300e6;
