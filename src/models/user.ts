export type User = {
    id: string,
    email: string,
    password_hash: string,
    storage_used: number,
    storage_quota: number,
    created_at: Date,
};

// same as User without password_hash
export type PublicUser = Omit<User, "password_hash">;

// remove password_hash field from user object
export function toPublicUser({ password_hash, ...rest }: User): PublicUser {
    return rest;
}