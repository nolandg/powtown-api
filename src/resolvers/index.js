const { authQueries, authMutations } = require('graphql-authentication');
const { forwardTo } = require('prisma-binding');

const forwardToConnectUser = (root, args, { user, db }, info) => {
  db.mutation.createPost(
    {
      data: {
        ...args.data,
        user: {
          connect: {
            id: user.id,
          },
        },
      },
    },
    info,
  );
};

const resolvers = {
  Query: {
    ...authQueries,
    postsConnection: forwardTo('db'),
    posts: forwardTo('db'),
    users: forwardTo('db'),
    user: forwardTo('db'),
    tags: forwardTo('db'),
    roles: forwardTo('db'),
    role: forwardTo('db'),
    permission: forwardTo('db'),
    permissions: forwardTo('db'),
  },
  Mutation: {
    ...authMutations,

    createTag: forwardTo('db'),
    deleteTag: forwardTo('db'),
    createRole: forwardTo('db'),
    deleteRole: forwardTo('db'),
    createPermission: forwardTo('db'),
    deletePermission: forwardTo('db'),
    updateRole: forwardTo('db'),
    updatePost: forwardTo('db'),

    createPost: forwardToConnectUser,
  },
};

module.exports = { resolvers };
