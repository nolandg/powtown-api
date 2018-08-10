const { rule, shield } = require('graphql-shield');
const { isAuthResolver } = require('graphql-authentication');

const isAuthenticated = rule()(isAuthResolver);

const hasPerm = perm => rule()(async (parent, args, context, info) => {
  const user = context.user;
  if(!user) return false;
  return !!user.permissions.find(p => perm.id === p.id);
});

const permissions = shield({
  Mutation: {
    createTag: hasPerm('create-tag'),
    createPost: hasPerm('create-post'),
  },
});

module.exports = { permissions };
