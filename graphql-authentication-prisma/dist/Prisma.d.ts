import { GraphqlAuthenticationAdapter, ID } from 'graphql-authentication';
export declare class GraphqlAuthenticationPrismaAdapter implements GraphqlAuthenticationAdapter {
    prismaContextName: string;
    constructor(options?: {
        prismaContextName?: string;
    });
    private db;
    findUserById(ctx: object, id: ID, info?: any): Promise<import("./generated/prisma").User | null>;
    findUserByEmail(ctx: object, email: string, info?: any): Promise<import("./generated/prisma").User | null>;
    userExistsByEmail(ctx: object, email: string): Promise<boolean>;
    private createUser;
    createUserBySignup(ctx: object, data: any): Promise<import("./generated/prisma").User>;
    createUserByInvite(ctx: object, data: any): Promise<import("./generated/prisma").User>;
    private updateUser;
    updateUserConfirmToken(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
    updateUserLastLogin(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
    updateUserPassword(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
    updateUserResetToken(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
    updateUserInfo(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
    updateUserCompleteInvite(ctx: object, userId: ID, data: any): Promise<import("./generated/prisma").User | null>;
}
