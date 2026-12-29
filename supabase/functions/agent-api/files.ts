import { ApiError, type AgentContext } from './context.ts';

/**
 * Stored files go to the agent through this function and not by a signed Storage URL.
 * In the cloud the proxy adds the agent token to every request for the project's host,
 * so a signed URL would arrive there with a second, unrelated credential, and nothing
 * documents that the hosted gateway lets such a request pass.
 */
export async function readStored(ctx: AgentContext, bucket: string, path: string): Promise<Blob> {
  const { data, error } = await ctx.deps.db.storage.from(bucket).download(path);
  if (error || !data) {
    throw new ApiError(404, 'not_found', 'The stored file cannot be opened', 'Skip this file.');
  }
  return data;
}

/** The content came from a mail or a scan, so no client may guess a richer type for it. */
export function fileResponse(content: Blob, mimeType: string): Response {
  return new Response(content, {
    headers: {
      'Content-Type': mimeType,
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
