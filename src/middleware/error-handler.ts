import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { HttpError } from "../lib/http-error.js";

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
    // if a download failes during the download, we don't want to send json since we already sent content type
    if (res.headersSent) {
        return next(err);
    }

    // our own http errors
    if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message });
    }

    // input & data validation error
    if (err instanceof ZodError) {
        return res.status(400).json({ error: "Invalid input.", issues: err.issues });
    }

    // postgres unique violation
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
        return res.status(409).json({ error: "Already exists." });
    }

    // unexpected error
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
}