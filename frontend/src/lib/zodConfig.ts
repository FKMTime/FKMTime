import { z } from "zod";

// The panel's Content-Security-Policy doesn't allow code made from strings.
// zod tries that to speed up parsing and falls back without it, but the
// browser still logs an error for the attempt. Schemas read this setting when
// they are created, so import this file before anything that has a schema.
z.config({ jitless: true });
