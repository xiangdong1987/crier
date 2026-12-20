// Zod-free constants, importable from content scripts via '@crier/protocol/limits'.

/** Feature flag the daemon lists in `welcome.features` when it can draft posts. */
export const FEATURE_DRAFT_POST = 'draft_post'
/** Feature flag the daemon lists when `posted` may come without a url (marked done by hand). */
export const FEATURE_MARK_DONE = 'mark_done'
/** Feature flag the daemon lists when it can take apart a post into the notes folder (analyze_post). */
export const FEATURE_ANALYZE_POST = 'analyze_post'
export const MAX_POST_IMAGES = 4
/** Max base64 length of one draft_post_image `data` (a downscaled JPEG). */
export const POST_IMAGE_MAX_B64 = 240_000
