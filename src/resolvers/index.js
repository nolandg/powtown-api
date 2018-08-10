const qatch = require('await-to-js').default;

const {
  authQueries,
  authMutations,
  getUserId,
} = require('graphql-authentication');

const resolvers = {
  Query: {
    ...authQueries,
    postsConnection: async (root, args, context, info) => {
      return await context.db.query.postsConnection({}, info);
    },
    posts: async (root, args, context, info) => {
      return await context.db.query.posts({}, info);
    },
    tags: async (root, args, context, info) => {
      return await context.db.query.tags({}, info);
    },
  },
  Mutation: {
    ...authMutations,

    createTag: async (root, args, context, info) => {
      return await context.db.mutation.createTag({data: args}, info);
    },

    deleteTag: async (root, args, context, info) => {
      return await context.db.mutation.createTag({data: args}, info);
    },

    createPost: async (root, args, context, info) => {
      const userId = getUserId(context);
      return await context.db.mutation.createPost(
        {
          data: {
            ...args,
            user: {
              connect: {
                id: userId,
              },
            },
          },
        },
        info
      );
    },
  },
};

module.exports = { resolvers };
