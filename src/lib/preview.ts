const SAFE_FILE_TYPES = /^(image\/(png|jpeg|gif|webp|avif|bmp)$|video\/|audio\/|application\/pdf$|text\/plain$)/;
const TEXT_FILE_TYPES = /^(text\/|application\/(json|xml|javascript)$|image\/svg\+xml$)/;

export function previewContentType(mimeType: string): string | null {
    if (SAFE_FILE_TYPES.test(mimeType)) {
        return mimeType;
    }
    if (TEXT_FILE_TYPES.test(mimeType)) {
        return "text/plain; charset=utf-8";
    }
    return null;
}