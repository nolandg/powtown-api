import { Context } from 'graphql-authentication';
/**
 * @deprecated Use prisma-binding's forwardTo('db') method instead in combination with graphql-shield to handle permissions.
 */
export declare function forwardTo({ unauthorized, bindingName }: {
    unauthorized?: boolean;
    bindingName?: string;
}): (parent: any, args: any, ctx: Context, info: any) => any;
