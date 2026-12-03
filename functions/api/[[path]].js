// Cloudflare Pages Function: Access JWT + VIEWER_EMAILS allowlist, then fixed SELECTs. Secrets come from Pages env only.
import { handleApiRequest } from '../../lib/viewer-api.mjs';

export async function onRequest(context) {
  return handleApiRequest(context);
}
