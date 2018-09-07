"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const prisma_binding_1 = require("prisma-binding");
const graphql_authentication_1 = require("graphql-authentication");
/**
 * @deprecated Use prisma-binding's forwardTo('db') method instead in combination with graphql-shield to handle permissions.
 */
function forwardTo({ unauthorized, bindingName }) {
    return (parent, args, ctx, info) => {
        if (!unauthorized) {
            graphql_authentication_1.getUserId(ctx);
        }
        return prisma_binding_1.forwardTo(bindingName || 'db')(parent, args, ctx, info);
    };
}
exports.forwardTo = forwardTo;
