/** The thread of the pages: everything done on their pixels, away from the screen (see pagework.ts). */
import type { Port } from './pagelink';
import { servePages } from './pageserve';

servePages(self as unknown as Port);
