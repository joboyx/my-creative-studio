import { z } from 'zod';

/*
 * The page CSP has no 'unsafe-eval'. Unless zod runs jitless, each object schema probes
 * `new Function` when it is made, and the browser reports that probe as a CSP violation even
 * though zod catches it. The schemas are made when their modules load, so main.tsx imports this
 * module first.
 */
z.config({ jitless: true });
