import bcrypt from "bcryptjs";
import { UserSql } from "../data/sql/user-sql.js";
import { toPublicUser, type PublicUser } from "../models/user.js";
import { HttpError } from "../lib/http-error.js";

export class UserService {
    constructor(private users: UserSql) {}

    async register(email: string, password: string): Promise<PublicUser> {
        email = email.toLowerCase();
        if (await this.users.findByEmail(email)) {
            throw new HttpError(409, "Email already in use!");
        }

        console.log("New user:", email);

        const hash = await bcrypt.hash(password, 12);
        return toPublicUser(await this.users.create(email, hash));
    }

    async login(email: string, password: string): Promise<PublicUser> {
        const user = await this.users.findByEmail(email.toLowerCase());
        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            throw new HttpError(401, "Invalid email or password!");
        }

        console.log("User logged in:", email);

        return toPublicUser(user);
    }

    async getById(id: string): Promise<PublicUser> {
        const user = await this.users.findById(id);
        if (!user) {
            throw new HttpError(404, "User not found!");
        }

        return toPublicUser(user);
    }
}