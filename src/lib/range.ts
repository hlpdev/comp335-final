export type ByteRange = { start: number, end: number };

export function parseRange(header: string | undefined, size: number): ByteRange | null | "invalid" {
    if (!header) {
        return null;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match || (match[1] === "" && match[2] === "")) {
        return "invalid";
    }

    let start: number;
    let end: number;
    if (match[1] === "") {
        start = Math.max(0, size - Number(match[2]));
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
    }

    if (start > end || start >= size) {
        return "invalid";
    }

    return { start, end };
}