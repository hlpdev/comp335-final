import { z } from "zod";

export const config = z.object({
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string(),
    SESSION_SECRET: z.string(),
    NODE_ENV: z.enum(["development", "production"]).default("development"),
}).parse(process.env);