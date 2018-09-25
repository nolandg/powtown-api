const { getUserId } = require('./utils');

const queries = {
  currentUser: async (parent, args, ctx, info) => {
    const id = getUserId(ctx);
    return ctx.graphqlAuthentication.adapter.findUserById(ctx, id, info);
  },
};

module.export = { queries };
