import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { Response } from "express";

// pipe a stream into the response; ignore the client closing prematurely, it's normal so we don't want to log it every time
export async function streamTo(source: Readable, res: Response): Promise<void> {
    try {
        await pipeline(source, res);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") {
            throw err;
        }
    }
}