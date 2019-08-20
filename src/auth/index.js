const { rule, shield } = require('graphql-shield');
const pluralize = require('pluralize');
const { getGraphQLProjectConfig } = require('graphql-config');
const _ = require('lodash');
const { getUser } = require('./getUser');

const pascalCaseToCamelCase = string => string.replace(/\w/, c => c.toLowerCase());

const defaultTypeAccessRule = (type, operation) => rule()(async (parent, args, context) => {
  let docs = null;
  const queryName = pluralize.plural(pascalCaseToCamelCase(type));

  if (operation !== 'create') {
    try {
      docs = await context.db.query[queryName](args);
    } catch (error) {
      console.error(error);
      throw (error);
    }
  }
  return context.user.canDo(operation, type, docs);
});

const requiresPermRule = perm => rule()(async (parent, args, context) => context.user.hasPerm(perm));
const requiresRoleRule = role => rule()(async (parent, args, context) => context.user.hasRole(role));

const publicRule = rule()(() => true);

const getNodeTypes = (schema) => {
  const types = [];
  _.forOwn(schema.getTypeMap(), (type) => {
    if (!type.getInterfaces) return;
    type.getInterfaces().forEach((i) => {
      if (i.name === 'Node') types.push(type.name);
    });
  });

  return types;
};

const generatePermissionsMiddleware = () => {
  const config = getGraphQLProjectConfig('./', 'db');
  const schema = config.getSchema();
  const types = getNodeTypes(schema);
  const queryRules = {};
  const mutationRules = {};

  // Default CRUD permissions
  types.forEach((type) => {
    const camelCaseTypeName = pascalCaseToCamelCase(type);
    const pluralCamelCaseTypeName = pluralize.plural(camelCaseTypeName);

    queryRules[camelCaseTypeName] = defaultTypeAccessRule(type, 'view');
    queryRules[pluralCamelCaseTypeName] = defaultTypeAccessRule(type, 'view');
    queryRules[`${pluralCamelCaseTypeName}Connection`] = defaultTypeAccessRule(type, 'view');
    mutationRules[`create${type}`] = defaultTypeAccessRule(type, 'create');
    mutationRules[`update${type}`] = defaultTypeAccessRule(type, 'update');
    mutationRules[`delete${type}`] = defaultTypeAccessRule(type, 'delete');
  });

  // Special PUBLIC permissions
  const publicMutations = [
    'signupByInvite', 'signup', 'confirmEmail', 'login', 'changePassword', 'triggerPasswordReset', 'passwordReset',
    'subscribeToEmailList', 'sendForm',
  ];
  const publicQueries = [
    'currentUser', 'permissions',
    'search', 'titleSuggestions',
  ];

  // Special non-public permissions
  queryRules.iCompassDocs = requiresPermRule('view-any-IDoc');
  mutationRules.inviteUser = requiresPermRule('invite-Users');
  mutationRules.uploadFile = requiresPermRule('create-File');

  // Super-user permissions
  mutationRules.resaveAllImages = requiresRoleRule('super-user');
  mutationRules.backupDb = requiresRoleRule('super-user');
  mutationRules.restoreDb = requiresRoleRule('super-user');

  publicMutations.forEach((m) => { mutationRules[m] = publicRule; });
  publicQueries.forEach((m) => { queryRules[m] = publicRule; });

  const permissions = shield({
    Query: queryRules,
    Mutation: mutationRules,
  });

  return permissions;
};

module.exports = {
  generatePermissionsMiddleware,
  getUser,
};
