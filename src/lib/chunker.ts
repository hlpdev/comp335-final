export async function* chunkStream(stream: AsyncIterable<Buffer>, size: number): AsyncGenerator<Buffer> {
    let parts: Buffer[] = [];
    let length = 0;

    for await (const data of stream) {
        parts.push(data);
        length += data.length;

        while (length >= size) {
            const all = Buffer.concat(parts);
            yield all.subarray(0, size);
            const rest = all.subarray(size);
            parts = rest.length > 0 ? [rest] : [];
            length = rest.length;
        }
    }

    if (length > 0) {
        yield Buffer.concat(parts);
    }
}