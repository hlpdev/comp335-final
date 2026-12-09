import type { Request, Response, NextFunction } from "express";
import { HttpError } from "../lib/http-error.js";

export function requireAuth(req: Request, res: Response, next: NextFunction) {
    if (!req.session.userId) {
        return next(new HttpError(401, "Unauthorized"));
    }   

    next();
}