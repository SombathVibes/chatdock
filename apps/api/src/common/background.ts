import { waitUntil } from '@vercel/functions';

/** True on Vercel, where the API only runs while it answers a request. */
export const isServerless = () => Boolean(process.env.VERCEL);

/** Work that may finish after the response. On Vercel the function stays awake for it. */
export function background(work: Promise<unknown>) {
  const safe = work.catch(() => {});
  if (isServerless()) waitUntil(safe);
}
