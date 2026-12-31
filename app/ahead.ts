import { headers } from 'next/headers';
import { preload } from 'react-dom';

/**
 * The browser sends these requests while it reads the HTML, together with the scripts, and the screen takes the answers.
 * Only in a document: inside the site the screen has asked already, and a robot doesn't need them.
 */
export async function ahead(...urls: string[]) {
  if ((await headers()).get('sec-fetch-dest') !== 'document') return;
  for (const url of urls) preload(url, { as: 'fetch', crossOrigin: 'anonymous' });
}
