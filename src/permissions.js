const { rule, shield } = require('graphql-shield');
const qatch = require('await-to-js').default;
const { getUserId: getUserIdFromGqlAuth } = require('graphql-authentication');

const convertPascalCaseToUnderscores = string => string.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`).replace(/^_/g, '');

const getFlattenedPerms = (user) => {
  const flattenedPerms = [];
  user.roles.forEach((role) => {
    role.permissions.forEach((permission) => {
      if(!flattenedPerms.find(p => p.id === permission.id)) flattenedPerms.push(permission);
    });
  });

  return flattenedPerms;
};

// ownership can be 'own' or 'any'
const userCanDo = (user, operation, ownership = 'own', type) => {
  type = convertPascalCaseToUnderscores(type);
  const perm = `${operation}-${ownership}-${type}`;
  return user.hasPerm(perm) || user.hasRole('super-user');
};

const attachUserMethods = (user) => {
  const permissions = getFlattenedPerms(user);

  user.hasPerm = function (perm) { return permissions.find(p => p.name === perm); };
  user.hasRole = function (role) { return this.roles.find(r => r.name === role); };
  user.canDoOnAny = function (operation, type) { return userCanDo(this, operation, 'any', type); };
  user.canDoOnOwn = function (operation, type) { return userCanDo(this, operation, 'own', type); };
  user.isOwner = function (doc, type) {
    if(!doc || !doc.user) return false;
    if(type === 'User') return doc.id === this.id; // Special case for User as owner is doc id
    return doc.user.id === this.id;
  };
  user.canDo = function (operation, type, doc) {
    return (
      this.canDoOnAny(operation, type) // allow if user can do this operation on any doc of this type
      || (this.isOwner(doc, type) && this.canDoOnOwn(type, operation)) // allow if user can do operation on own docs of this type
    );
  };
};

const createAnnonUser = () => ({
  id: '0',
  name: 'anonymous',
  isAuthenticated: false,
  isAnnon: true,
  roles: ['annon'],
});

const getUserId = async (request, graphqlAuthentication) => {
  try { return await getUserIdFromGqlAuth({ request, graphqlAuthentication }); } catch(error) { return ''; }
};

const getUser = async (request, db, graphqlAuthentication) => {
  const userId = await getUserId(request, graphqlAuthentication);
  const query = `
    query User($where: UserWhereUniqueInput!){
      user(where: $where) {
        id
        name
        roles {
          permissions {
            id
            name
          }
        }
      }
    }
  `;
  const variables = { where: { id: userId } };
  const [error, data] = await qatch(db.request(query, variables));

  let user = null;

  if(error || !data || !data.user) {
    if(error) console.error('Error getting user for context: ', error);
    user = createAnnonUser();
  }else{
    user = data.user;
    user.isAnnon = false;
    user.isAuthenticated = true;
  }

  attachUserMethods(user);
  user = Object.freeze(user);
  return user;
};

const defaultTypeAccessRule = () => rule()(async (parent, args, { user }, info) => {
  if(!user) return false;

  const type = info.parentType.name.toLowerCase();
  const mutationFirstLowerWord = info.path.prev.key.match(/[a-z]+/g);
  const operation = mutationFirstLowerWord.length > 0 ? mutationFirstLowerWord[0] : 'unknown_operation';

  return user.canDo(operation, type);
});

const permissions = shield({
  Post: defaultTypeAccessRule,
});

module.exports = {
  permissions,
  getUser,
};
