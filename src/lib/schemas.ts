import { z } from "zod";

export const idSchema = z.uuid();
export const optionalIdSchema = z.uuid().nullable();

// filename, with no in-path directory operations and slashes, 1-255 chars
export const nameSchema = z.string().trim().min(1).max(255).refine(n => !/[\/\\]/.test(n) && n !== "." && n !== "..");