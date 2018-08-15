const { rule, shield } = require('graphql-shield');
const qatch = require('await-to-js').default;
const { getUserId: getUserIdFromGqlAuth } = require('graphql-authentication');
const _ = require('lodash');

const convertPascalCaseToUnderscores = string => string.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`).replace(/^_/g, '');

const extractPermsFromRole = (role) => {
  let perms = role.permissions;
  if(role.roles && role.roles.length) {
    role.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  }
  return perms;
};

const getFlattenedPerms = (user) => {
  let perms = [];
  user.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  perms = _.uniqBy(perms, 'id');
  return perms;
};

// ownership can be 'own' or 'any'
const userCanDo = (user, operation, ownership = 'own', type) => {
  type = convertPascalCaseToUnderscores(type);
  const perm = operation !== 'create'
    ? `${operation}-${ownership}-${type}`
    : `${operation}-${type}`;
  return user.hasPerm(perm) || user.hasRole('super-user');
};

const attachUserMethods = (user) => {
  const permissions = getFlattenedPerms(user);

  user.hasPerm = function (perm) {
    return !!permissions.find(p => p.name === perm);
  };
  user.hasRole = function (role) { return !!this.roles.find(r => r.name === role); };
  user.canDoOnAny = function (operation, type) { return userCanDo(this, operation, 'any', type); };
  user.canDoOnOwn = function (operation, type) { return userCanDo(this, operation, 'own', type); };
  user.isOwner = function (doc, type) {
    if(!doc) return false;
    if(type === 'User') return doc.id === this.id; // Special case for User as owner is doc id
    if(!doc.user) return false;
    return doc.user.id === this.id;
  };
  user.canDo = function (operation, type, doc) {
    return (
      this.canDoOnAny(operation, type) // allow if user can do this operation on any doc of this type
      || (this.isOwner(doc, type) && this.canDoOnOwn(type, operation)) // allow if user can do operation on own docs of this type
    );
  };
};

const getUserId = async (request, graphqlAuthentication) => {
  try {
    return await getUserIdFromGqlAuth({ request, graphqlAuthentication });
  } catch(error) {
    return '';
  }
};

const getUser = async (request, db, graphqlAuthentication) => {
  const userId = await getUserId(request, graphqlAuthentication);
  const query = `
    query User($where: UserWhereUniqueInput!){
      user(where: $where) {
        id
        name
        # Roles can contain roles so get to a few layers or recursion
        roles {
          id
          roles {
            id
            roles {
              id
              roles {
                permissions {
                  id
                  name
                }
              }
              permissions {
                id
                name
              }
            }
            permissions {
              id
              name
            }
          }
          permissions {
            id
            name
          }
        }
      }
    }
  `;
  let variables = userId ? { where: { id: userId } } : { where: { email: 'anonymous' } };
  let [error, data] = await qatch(db.request(query, variables));

  let user = null;

  if(error) {
    throw new Error('Error getting user for context: ', error);
  } else if(!userId && (!data || !data.user)) {
    // we already tried to get annon user and failed
    throw new Error('Error getting annon user for context', error);
  } else if(!data || !data.user) {
    // Failed to get user doc for a supplied user id, try to get annon user
    variables = { where: { email: 'anonymous' } };
    [error, data] = await qatch(db.request(query, variables));
    if(error || !data || !data.user) throw new Error('Error getting annon user for context: ', error);
  }

  user = data.user;
  user.isAnnon = false;
  user.isAuthenticated = true;

  attachUserMethods(user);
  user = Object.freeze(user);
  return user;
};

const defaultTypeAccessRule = (type, operation) => rule()(async (parent, args, context, info) => {
  const doc = await context.db.query[type.toLowerCase()]({ where: args.where });
  return context.user.canDo(operation, type, doc);
});

const permissions = shield({
  Query: {
    posts: defaultTypeAccessRule('Post', 'view'),
  },
  Mutation: {
    createPost: defaultTypeAccessRule('Post', 'create'),
    updatePost: defaultTypeAccessRule('Post', 'update'),
    deletePost: defaultTypeAccessRule('Post', 'delete'),
  },
});

module.exports = {
  permissions,
  getUser,
};
