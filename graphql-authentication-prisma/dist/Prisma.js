"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const graphql_tag_1 = require("graphql-tag");
// Build query AST of fields required/expected by this package
const userQuery = graphql_tag_1.default `
  {
    id
    email
    password
    name
    inviteToken
    inviteAccepted
    emailConfirmed
    emailConfirmToken
    resetToken
    resetExpires
    deletedAt
    lastLogin
    joinedAt
  }
`;
class GraphqlAuthenticationPrismaAdapter {
    constructor(options = {}) {
        this.prismaContextName = 'db';
        if (options && options.prismaContextName) {
            this.prismaContextName = options.prismaContextName;
        }
    }
    db(ctx) {
        const db = ctx[this.prismaContextName];
        if (!db) {
            throw new Error(`The Prisma binding is not attached to the \`${this.prismaContextName}\` property on your context.`);
        }
        return db;
    }
    findUserById(ctx, id, info) {
        return this.db(ctx).query.user({ where: { id } }, info);
    }
    findUserByEmail(ctx, email, info) {
        const query = userQuery;
        // Check if application requested any additional fields of the User object
        // or supplied any fragments.
        // If so, merge them in with the required above
        if (info) {
            query.definitions = query.definitions.filter(def => def.kind !== 'FragmentDefinition');
            const requiredSelections = query.definitions[0].selectionSet.selections;
            const topLevelSelections = info.operation.selectionSet.selections[0].selectionSet.selections;
            const userSelections = topLevelSelections.find(s => s.name.value === 'user');
            if (userSelections) {
                query.definitions[0].selectionSet.selections = [
                    ...requiredSelections,
                    ...userSelections.selectionSet.selections
                ];
            }
            if (info.fragments) {
                for (const fragmentName in info.fragments) {
                    const fragment = info.fragments[fragmentName];
                    query.definitions.push(fragment);
                }
            }
        }
        return this.db(ctx).query.user({ where: { email } }, query);
    }
    userExistsByEmail(ctx, email) {
        return this.db(ctx).exists.User({ email });
    }
    createUser(ctx, data) {
        return this.db(ctx).mutation.createUser({
            data
        });
    }
    createUserBySignup(ctx, data) {
        return this.createUser(ctx, data);
    }
    createUserByInvite(ctx, data) {
        return this.createUser(ctx, data);
    }
    updateUser(ctx, userId, data) {
        return this.db(ctx).mutation.updateUser({
            where: { id: userId },
            data
        });
    }
    updateUserConfirmToken(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
    updateUserLastLogin(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
    updateUserPassword(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
    updateUserResetToken(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
    updateUserInfo(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
    updateUserCompleteInvite(ctx, userId, data) {
        return this.updateUser(ctx, userId, data);
    }
}
exports.GraphqlAuthenticationPrismaAdapter = GraphqlAuthenticationPrismaAdapter;
