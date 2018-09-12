const { authQueries, authMutations } = require('graphql-authentication');
const { forwardTo: forwardToPrisma } = require('prisma-binding');
const iCompassResolvers = require('./iCompass');

const { getAnnonUser } = require('../permissions/getUser');

const forwardToPrismaDb = forwardToPrisma('db');

const REQUEST_DELAY = 500;

const delayPromise = (promise, time) => Promise.all([
  promise,
  new Promise(resolve => setTimeout(resolve, time)),
]).then(([response]) => response);

const forwardToConnectUser = async (root, args, { user, db }, info) => {
  const delayed = delayPromise(db.mutation.createPost(
    {
      data: {
        ...args.data,
        user: {
          connect: { id: user.id },
        },
      },
    },
    info,
  ), REQUEST_DELAY);

  return delayed;
};

function forward(...args) {
  return delayPromise(forwardToPrismaDb(...args), REQUEST_DELAY);
}

const resolvers = {
  Query: {
    ...authQueries,

    currentUser: async (root, args, ctx, info) => {
      let user = ctx.user;
      try {
        user = { ...user, ...await authQueries.currentUser(root, args, ctx, info) };
      } catch(error) {
        // ctx should already have the annon user loaded
      }

      return user;
    },

    postsConnection: forward,
    posts: forward,
    users: forward,
    user: forward,
    tags: forward,
    roles: forward,
    role: forward,
    permission: forward,
    permissions: forward,
    menu: forward,
    menus: forward,

    ...iCompassResolvers,
  },
  Mutation: {
    ...authMutations,

    createTag: forward,
    deleteTag: forward,
    createRole: forward,
    deleteRole: forward,
    createPermission: forward,
    deletePermission: forward,
    updateRole: forward,
    createMenu: forward,
    updateMenu: forward,
    deleteMenu: forward,

    createPost: forwardToConnectUser,
    updatePost: forward,
    deletePost: forward,
  },
};

module.exports = { resolvers };
